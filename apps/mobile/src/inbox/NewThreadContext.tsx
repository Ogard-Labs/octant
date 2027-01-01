import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  createMobileCheckoutThreadWithFirstTurn,
  createMobileScratchProject,
  createMobileFolderThreadWithFirstTurn,
  fetchMobileCheckoutProjects,
  fetchMobileFolderProjects,
  keepDeclaredModelOptionValues,
  encodeMobileModelOptionId,
  mobileAttachmentOffer,
  mobileModeAttachmentOffer,
  mobileCheckoutProjectWorkspace,
  MobileCheckoutCreationFailure,
  MobileInboxFailure,
  RESTRICTED_REMOTE_SESSION,
  type MobileCheckoutCreationRetry,
  type MobileCheckoutFields,
  type MobileCheckoutProposal,
  type MobileCheckoutProjectOption,
  type MobileInboxRow,
  type MobileProviderDirectoryEntry,
  type MobileThreadIssue,
  type MobileFolderProjectOption,
} from "@octant/client-runtime";
import { changeMobileTodos } from "@octant/client-runtime/mobile-todo-client";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  MAX_CODE_OPERATION_TEXT_BYTES,
  type NewThreadWorkspace,
  type ProviderMention,
  type ProviderModelOptionValues,
  type ProviderSlashCommand,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { TerminalSessionSummary } from "@octant/client-runtime";
import type { Todo } from "@octant/contracts/todos";
import { isValidBranchName } from "@octant/domain/code-worktree-naming";
import * as Clipboard from "expo-clipboard";
import type { MobileIssueRouteParams } from "../issues/issuePresentation";
import { MOBILE_COPY } from "../copy";
import { buildMobilePromptDeepLink, type MobilePromptLinkTarget } from "../notifications/deepLinks";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import {
  mobileTodoLinkCommand,
  mobileTodoStartDraft,
  type MobileStartedThread,
} from "../todos/todosPresentation";
import { AttachSourceSheet } from "../ui/AttachSourceSheet";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { TerminalSessionPickerSheet } from "./TerminalSessionPickerSheet";
import { useVoiceDictation, type ComposerVoice } from "../voice/useVoiceDictation";
import { appendTranscript } from "../voice/voiceDictation";
import { CheckoutSheet } from "./CheckoutSheet";
import { validateCheckoutFields } from "./checkoutValidation";
import { ISSUES_COPY } from "../issues/issuesCopy";
import type { KeptPairing } from "./keptThreads";
import { useMobileThreads } from "./MobileThreadsContext";
import { ThreadViewsContext } from "./useThreadViews";
import type { ComposerInserts } from "../ui/composerInserts";
import type { AgentMentionScope } from "../ui/useAtMentionResults";
import { createRequestGuard } from "./requestGuard";
import { chosenReasoningLabel, selectableModelSettings } from "./modelSettings";
import { usePlacement } from "./usePlacement";
import { discardPickedCopy } from "./thread/pickAttachment";
import { useOutboxIfAny } from "../outbox/OutboxContext";
import type { WaitingMessage } from "../outbox/outbox";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import { heldFromWaiting, heldToWait, newThreadToWait } from "./waitingNewThread";
import {
  useNewThreadAttachments,
  type HeldAttachment,
  type HeldUploadState,
} from "./useNewThreadAttachments";
import { leaveUnattachedLabels, useDraftAttachments } from "./useDraftAttachments";
import type { MissingDraftFilesProps } from "./MissingDraftFiles";
import { t } from "../language/translate";

/** Context passed when starting a checkout thread from a pull request. */
export interface PullRequestCheckoutThreadSource {
  readonly hostId: string;
  readonly projectId: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  /** Forge host when connected to GitHub Enterprise rather than `github.com`. */
  readonly host?: string | undefined;
  readonly number: number;
  readonly title: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly url?: string | undefined;
}

/** An issue a new checkout thread starts from, by the reference its computer reads it with. */
export interface IssueCheckoutThreadSource {
  readonly hostId: string;
  /** How the prompt and the page name it, such as `acme/octant#41` or `ENG-12`. */
  readonly reference: string;
  readonly title: string;
  /** Goes to the host, which reads the issue again itself. */
  readonly issue: MobileThreadIssue;
  /** The GitHub repository whose Project the thread starts in, as `owner/name`. */
  readonly repository?: string | undefined;
}

/** The New thread page, which New opens from every place. */
export interface NewThread {
  readonly openNewThread: () => void;
  /** Opens New thread with this Project selected. */
  readonly startCheckoutThreadFromProject: (source: {
    readonly hostId: string;
    readonly projectId: string;
  }) => void;
  /** Prepares a draft for one pull request and its checkout. */
  readonly startCheckoutThreadFromPullRequest: (source: PullRequestCheckoutThreadSource) => void;
  /** Prepares a draft for one issue. The thread starts on Send. */
  readonly startCheckoutThreadFromIssue: (source: IssueCheckoutThreadSource) => void;
  /** Why this computer takes no new thread from the phone; New is off while it stands. */
  readonly accessReason: string | undefined;
  /** What a new thread waits on besides access: a computer gone stale. */
  readonly staleReason: string | undefined;
}

/** The checkout chosen before the first send. */
export interface NewThreadCheckout {
  readonly workspace: NewThreadWorkspace;
  /** False for Server Projects, which run directly in their bound folder without local worktrees. */
  readonly allowsWorkspaceChoice: boolean;
  /** The branch and remote are shown for a check before the thread is made. */
  readonly checked: boolean;
  readonly onSelectWorkspace: (workspace: NewThreadWorkspace) => void;
  readonly onSelectChecked: (checked: boolean) => void;
}

/**
 * What the New thread page shows and changes. The draft lives above the
 * pages, so it is the same draft wherever the page is opened from, and after
 * a fold or a resize swaps the phone's navigation for the workbench's.
 */
export interface PendingPromptLinkConfirmation {
  readonly mode: ThreadRoute;
  readonly prompt: string;
  readonly onReplace: () => void;
  readonly onKeep: () => void;
}

export interface RetainedNewThreadDraftSummary {
  readonly id: string;
  readonly mode: ThreadRoute;
  readonly prompt: string;
  readonly attachmentCount: number;
  readonly onRestore: () => void;
  readonly onDiscard: () => void;
}

interface SelectedTerminalSession {
  readonly request: TerminalSessionImportRequest;
  readonly title: string;
}

/** Only the in-memory draft owns the host's unanswered first send. */
interface PendingCheckoutRetry {
  readonly retry: MobileCheckoutCreationRetry;
  readonly pairing: string;
  readonly scratch?: MobileCheckoutProjectOption;
  readonly projectId: string | undefined;
  readonly attachmentIds: ReadonlyArray<string>;
  readonly modelOptionId: string;
  readonly modelOptionValues: ProviderModelOptionValues;
  readonly workspace: NewThreadWorkspace | undefined;
  readonly checked: boolean;
  readonly coordinator: boolean;
  readonly terminalSession: SelectedTerminalSession | undefined;
}

function retryPairing(host: KeptPairing | undefined) {
  return host === undefined
    ? undefined
    : JSON.stringify([host.hostId, host.hostKeyFingerprint, host.keyId]);
}

interface RetainedNewThreadDraft {
  readonly id: string;
  readonly mode: ThreadRoute;
  readonly prompt: string;
  readonly projectId?: string | undefined;
  readonly hostId?: string | undefined;
  readonly attachments: ReadonlyArray<HeldAttachment>;
  readonly missingFiles: ReadonlyArray<string>;
  readonly checkoutRetry?: PendingCheckoutRetry;
  readonly linkedModelOptionId?: string | undefined;
  readonly linkedModelOptionValues?: ProviderModelOptionValues | undefined;
  readonly linkedBranch?: string | undefined;
  readonly todoSource?: { readonly todoId: string; readonly projectId?: string } | undefined;
  readonly pullRequestSource?: { readonly number: number; readonly projectId: string } | undefined;
  readonly issueSource?: IssueCheckoutThreadSource | undefined;
}

interface PendingPromptHints {
  readonly mode: ThreadRoute;
  /** The computer whose Projects answer the hints; absent takes whichever are read. */
  readonly hostId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}

export interface NewThreadPage {
  readonly inserts: ComposerInserts | undefined;
  readonly openInsertRef: RefObject<(() => void) | null>;
  readonly agentMentionScope: AgentMentionScope | undefined;
  readonly providerDirectory: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly mode: ThreadRoute;
  readonly prompt: string;
  /** The draft the page holds, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly modelLabel: string;
  readonly modelDriverKind: string | undefined;
  /** The chosen model's provider commands, offered while the message begins with `/`. */
  readonly slashCommands: ReadonlyArray<ProviderSlashCommand> | undefined;
  /** The chosen model's provider skills and plugins, offered in `/` and `$`. */
  readonly slashMentions: ReadonlyArray<ProviderMention> | undefined;
  readonly slashProviderLabel: string | undefined;
  readonly placementLabel: string | undefined;
  readonly projectLabel: string | undefined;
  readonly canStartWithoutFolder: boolean;
  /** The host is making the thread. */
  readonly creating: boolean;
  readonly editable: boolean;
  /** Calm notice for the current draft (e.g. hidden characters cleaned from a prompt link). */
  readonly draftNotice?: string | undefined;
  /** What Copy prompt link did, for a moment. */
  readonly promptLinkNotice?: string | undefined;
  readonly error: string | undefined;
  /** Projects on the selected computer, plus its private folder option. */
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly detail?: string;
  }>;
  /** The paired computers a new thread may go to. */
  readonly hosts: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly selectedHostId: string | undefined;
  readonly selectedProjectId: string | undefined;
  readonly placementDisabledReason: string | undefined;
  /** The computer cannot be reached, so Send keeps the thread on the phone. */
  readonly waits: boolean;
  /** Dictation through the host; absent while the host is not ready for it. */
  readonly voice: ComposerVoice | undefined;
  /** Where the draft came from ("From to-do"); removing it leaves an ordinary draft. */
  readonly sourceLabel: string | undefined;
  readonly sourceIssue?: MobileIssueRouteParams | undefined;
  readonly onRemoveSource: () => void;
  readonly onChangePrompt: (value: string) => void;
  readonly onPressModel: () => void;
  readonly onSelectHost: (hostId: string) => void;
  readonly onSelectProject: (projectId: string) => void;
  /** Chooses a Project added while the page was open, before the page has listed it. */
  readonly onProjectAdded: (project: {
    readonly hostId: string;
    readonly projectId: string;
    readonly mode: FolderBoundRoute;
  }) => void;
  readonly onRefreshHost: () => void;
  readonly onSubmit: () => void;
  /** The files the first message carries, and the way to add one where this mode takes them. */
  readonly attachments: {
    readonly held: ReadonlyArray<HeldAttachment>;
    readonly progress: ReadonlyMap<string, HeldUploadState>;
    readonly missing: MissingDraftFilesProps;
    readonly onRemove: (id: string) => void;
    /** Opens the + sheet, which copies a prompt link even where no file is taken. */
    readonly onPressAttach: (() => void) | undefined;
  };
  /** Where a new checkout thread starts. */
  readonly checkout: NewThreadCheckout | undefined;
  /** Local Projects can take over a terminal session if the pairing allows it. */
  readonly terminalSession?: {
    readonly selectedTitle: string | undefined;
    readonly onOpenPicker: () => void;
    readonly onClear: () => void;
  };
  /** Offer a Coordinator only for an eligible Project with a folder or checkout. */
  readonly coordinator?: {
    readonly enabled: boolean;
    readonly onToggle: (enabled: boolean) => void;
  };
  /** Present when a prompt link arrived while an existing draft had unsent words or attachments. */
  readonly pendingPromptLink?: PendingPromptLinkConfirmation | undefined;
  /** Drafts displaced by confirming a linked prompt, available to restore or discard. */
  readonly savedDrafts: ReadonlyArray<RetainedNewThreadDraftSummary>;
  /** Show the base branch supplied by the prompt link before sending. */
  readonly linkedBranch?: string | undefined;
  readonly onClearLinkedBranch?: (() => void) | undefined;
  /**
   * Whether the page being shown was just asked for, and so takes the
   * keyboard; asking once answers it. A page the navigation brings back after
   * a fold or a turn waits for a tap, as an open thread does: taking the
   * keyboard again while the old page's keyboard was still leaving left the
   * composer under the keys (iPhone 18 Pro turned on its side, iOS 27.2).
   */
  readonly takesKeyboard: () => boolean;
}

const Context = createContext<NewThread | undefined>(undefined);
const PageContext = createContext<NewThreadPage | undefined>(undefined);

/** The one draft New thread holds, which says whose typing a send may claim. */
const HOME_TYPED_SCOPE = "mobile-home";

/** Sentinel for a fresh, host-created working folder. Never sent as a Project ID. */
export const NO_PROJECT_OPTION_ID = "__octant_no_project__";
/** For hosts that already offer a folderless start, never serialized as a project. */
export const WITHOUT_FOLDER_OPTION_ID = "__octant_without_folder__";

function sourceIssueRoute(source: IssueCheckoutThreadSource): MobileIssueRouteParams {
  const issue = source.issue;
  return {
    hostId: source.hostId,
    issue:
      "issueContext" in issue
        ? {
            forge: "github",
            owner: issue.issueContext.owner,
            name: issue.issueContext.name,
            number: issue.issueContext.number,
          }
        : {
            forge: "linear",
            issueId: issue.linearIssueContext.id,
            identifier: source.reference,
            accountRef: issue.linearIssueContext.accountRef,
          },
  };
}

const PROMPT_LINK_NOTICE_MS = 2_500;

function normalizedRepositoryIdentity(repo: string, host?: string): string | undefined {
  const parts = repo
    .trim()
    .toLowerCase()
    .split("/")
    .filter((part) => part.length > 0);
  if (parts.length === 3) {
    return `${parts[0]}/${parts[1]}/${parts[2]}`;
  }
  if (parts.length === 2) {
    const normalizedHost = host?.trim().toLowerCase();
    const resolvedHost =
      normalizedHost !== undefined && normalizedHost.length > 0 ? normalizedHost : "github.com";
    return `${resolvedHost}/${parts[0]}/${parts[1]}`;
  }
  return undefined;
}

export function useNewThread(): NewThread {
  const value = useContext(Context);
  if (value === undefined) throw new Error("New threads start inside NewThreadProvider.");
  return value;
}

export function useNewThreadPage(): NewThreadPage {
  const value = useContext(PageContext);
  if (value === undefined) throw new Error("The New thread page opens inside NewThreadProvider.");
  return value;
}

export function NewThreadProvider(props: {
  readonly children: ReactNode;
  /** Shows the New thread page: pushed over the place on a phone, on the stage of the workbench. */
  readonly onOpenPage: () => void;
  /** The thread a send made, which takes the New thread page's place. */
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** A Start pressed on To-dos: the page opens with it once this computer's Projects are read. */
  readonly todoStart?: Todo | undefined;
  readonly onTodoStartOpened?: (() => void) | undefined;
  /** Monotonic trigger from a Home Screen "New thread" quick action; opens the page without sending. */
  readonly quickActionNewThreadKey?: number | undefined;
  /** Pre-fills the draft from an `octant://{mode}/new?...` link without auto-sending. */
  readonly promptLinkStart?: MobilePromptLinkTarget | undefined;
  readonly onPromptLinkOpened?: (() => void) | undefined;
  /** Whether the list took the link to a thread a Start made. */
  readonly onTodoLinked?:
    | ((todoId: string, thread: MobileStartedThread, linked: boolean) => void)
    | undefined;
}) {
  const {
    onOpenThread,
    onTodoLinked,
    onTodoStartOpened,
    todoStart,
    promptLinkStart,
    onPromptLinkOpened,
  } = props;
  const { environment, transport, hosts, hostsLoaded, placementHostId, setPlacementHostId } =
    useMobileSession();
  const focus = useContext(ThreadViewsContext)?.focus;
  const { refresh, drafts, modelPreferences, composerInserts, lastStanding } = useMobileThreads();
  const outbox = useOutboxIfAny();
  const [creating, setCreating] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [composerError, setComposerError] = useState<string | undefined>();
  const [draftNotice, setDraftNotice] = useState<string | undefined>();
  const [linkedModelOptionId, setLinkedModelOptionId] = useState<string | undefined>();
  const [linkedModelOptionValues, setLinkedModelOptionValues] = useState<ProviderModelOptionValues>(
    {},
  );
  const [linkedBranch, setLinkedBranch] = useState<string | undefined>();
  const [pendingPromptHints, setPendingPromptHints] = useState<PendingPromptHints | undefined>();
  const [pendingPromptLink, setPendingPromptLink] = useState<MobilePromptLinkTarget | undefined>();
  const [retainedDrafts, setRetainedDrafts] = useState<ReadonlyArray<RetainedNewThreadDraft>>([]);
  const retainedDraftsRef = useRef(retainedDrafts);
  retainedDraftsRef.current = retainedDrafts;
  useEffect(
    () => () => {
      for (const draft of retainedDraftsRef.current) {
        for (const file of draft.attachments) {
          if (file.uri !== undefined) discardPickedCopy(file.uri);
        }
      }
    },
    [],
  );
  const [modelOpen, setModelOpen] = useState(false);
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [selectedTerminalSession, setSelectedTerminalSession] = useState<SelectedTerminalSession>();
  // Read when the page is asked for, so New stays one function while the
  // navigation it opens the page in changes with the window's width.
  const onOpenPage = useRef(props.onOpenPage);
  onOpenPage.current = props.onOpenPage;
  const keyboardAsked = useRef(false);
  const openPage = useCallback(() => {
    keyboardAsked.current = true;
    onOpenPage.current();
  }, []);
  const takesKeyboard = useCallback(() => {
    const asked = keyboardAsked.current;
    keyboardAsked.current = false;
    return asked;
  }, []);
  // A Project keeps its host and kind, even when two computers use the same ID.
  const [selection, setSelection] = useState<{
    readonly mode: ThreadRoute;
    readonly hostId?: string | undefined;
    readonly projectId?: string | undefined;
  }>();
  const [folderProjects, setFolderProjects] = useState<ReadonlyArray<MobileFolderProjectOption>>(
    [],
  );
  const [checkoutProjects, setCheckoutProjects] = useState<
    ReadonlyArray<MobileCheckoutProjectOption>
  >([]);
  // Set once the Projects of the computer new threads go to are read, so a
  // Start picks its Project from them rather than from an empty list.
  // "failed" when either list could not be read: an empty list is then no
  // proof the to-do's Project is missing, so a Start says so instead.
  const [projectsRead, setProjectsRead] = useState<"no" | "read" | "failed">("no");
  // The computer those Projects are on: right after a change of computer the
  // last one's still stand here for a moment.
  const projectsHost = useRef<string | undefined>(undefined);
  // The to-do this draft came from; the host's create command carries nothing about it.
  const [todoSource, setTodoSource] = useState<
    { readonly todoId: string; readonly projectId?: string } | undefined
  >();
  const [pullRequestSource, setPullRequestSource] = useState<
    { readonly number: number; readonly projectId: string } | undefined
  >();
  const [issueSource, setIssueSource] = useState<IssueCheckoutThreadSource | undefined>();
  const [pendingRetry, setPendingRetry] = useState<PendingCheckoutRetry>();
  // The person's choices for the next checkout thread; a Project's own habit
  // stands until they choose where it starts.
  const [checkoutWorkspace, setCheckoutWorkspace] = useState<NewThreadWorkspace | undefined>();
  const [checkoutChecked, setCheckoutChecked] = useState(false);
  const [startAsCoordinator, setStartAsCoordinator] = useState(false);
  const [checkoutProposal, setCheckoutProposal] = useState<MobileCheckoutProposal | undefined>();
  // Asks the computer for its Projects again, after one was added.
  const [projectReads, setProjectReads] = useState(0);
  const projectRequestGuard = useRef(createRequestGuard()).current;
  const checkoutResolver = useRef<((fields: MobileCheckoutFields | undefined) => void) | undefined>(
    undefined,
  );

  const {
    placementTransport,
    placementLabel,
    placementHealth,
    standing: standingNow,
    placementAccessReason,
    placementDisabledReason,
    refreshPlacement,
    staleGate,
    models,
    modelOptionId,
    setModelOptionId,
    modelOptionValues,
    setModelOptionValue,
    selectedModel,
    modelLabel,
    createFolderlessThread,
  } = usePlacement({ fallbackToFirstHost: false });
  // While the computer cannot be reached the draft may wait on the phone, on
  // what that computer last said this phone may do. It is asked again then.
  const heldStanding =
    placementTransport !== undefined &&
    outbox !== undefined &&
    (placementHealth === "stale" || placementHealth === "unavailable")
      ? lastStanding(placementTransport.hostId)
      : undefined;
  const waits = heldStanding !== undefined && heldStanding.accessLevel !== "read-only";
  const standing = heldStanding ?? standingNow;
  const isOwner =
    standing !== undefined &&
    standing !== RESTRICTED_REMOTE_SESSION &&
    standing.actsAsHostPerson &&
    standing.accessLevel !== "read-only";
  // The built-in demo can answer a message but has no private folder service.
  const canStartScratch = isOwner && environment.kind !== "mock";
  const hostId = placementTransport?.hostId;
  const composerMode =
    selection?.mode ?? (canStartScratch ? THREAD_ROUTE.folder : THREAD_ROUTE.text);
  const projectId =
    selection === undefined
      ? canStartScratch
        ? NO_PROJECT_OPTION_ID
        : undefined
      : selection.hostId === hostId
        ? selection.projectId
        : undefined;
  // Once a person writes, a change of standing cannot silently give this
  // draft a working folder, take it away, or move it to another Project.
  useEffect(() => {
    if (
      selection === undefined &&
      hostId !== undefined &&
      placementAccessReason === undefined &&
      prompt.trim()
    ) {
      setSelection({ mode: composerMode, hostId, projectId });
    }
  }, [composerMode, hostId, placementAccessReason, projectId, prompt, selection]);
  // The unsent message, kept per computer with its mode. The trailing "new"
  // keeps it under the computer's prefix, which drops it with the computer, and
  // cannot meet a thread's own key.
  const draftHost = hosts.find((host) => host.hostId === placementTransport?.hostId);
  const newDraftKey =
    draftHost === undefined ? undefined : `${draftHost.hostKeyFingerprint}:${draftHost.hostId}:new`;
  // A reconnect replaces the transport, but the same pairing must reconcile
  // the original operation before it can start another turn.
  const retryHostId = hostId ?? placementHostId ?? selection?.hostId;
  const pairing = retryPairing(hosts.find((host) => host.hostId === retryHostId));
  const retryProjectId = hostId === undefined ? selection?.projectId : projectId;
  const promptNow = useRef(prompt);
  promptNow.current = prompt;
  const restoredDraft = useRef<string | undefined>(undefined);
  // Words just brought back whose prompt has not rendered yet.
  const restoring = useRef(false);
  useEffect(() => {
    if (newDraftKey === undefined) return;
    // The kept file is read after the app starts, so this asks again when it arrives.
    const bringBack = () => {
      if (restoredDraft.current === newDraftKey) return;
      const kept = drafts.read(newDraftKey);
      if (kept === "" || promptNow.current !== "") return;
      restoredDraft.current = newDraftKey;
      restoring.current = true;
      setPrompt(kept);
      const mode = drafts.readMode(newDraftKey);
      if (mode !== undefined) {
        setSelection({ mode, hostId, projectId: drafts.readProjectId(newDraftKey) });
      }
    };
    bringBack();
    return drafts.onChange(bringBack);
  }, [drafts, hostId, newDraftKey]);
  const keptDraftKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (newDraftKey === undefined) return;
    const before = keptDraftKey.current;
    keptDraftKey.current = newDraftKey;
    // The words went with the page to another computer; they are not kept twice.
    if (before !== undefined && before !== newDraftKey) {
      const names = drafts.readAttachmentNames(before);
      // Keep a file-only reminder on its original computer. A live file
      // selection follows the composer separately when the person moves it.
      if (names.length && prompt !== "") {
        drafts.keepAttachmentNames(newDraftKey, names);
        drafts.keepAttachmentNames(before, []);
      } else if (names.length) {
        leaveUnattachedLabels(drafts, before, heldAttachmentsRef.current);
      }
      drafts.keep(before, "");
    }
    // Until the kept words are back, an empty page does not delete them; once
    // words were typed here, an empty page does.
    if (prompt !== "") {
      restoredDraft.current = newDraftKey;
      restoring.current = false;
    } else if (restoring.current) {
      // Writing the empty prompt now would delete the words and restart their 7 days.
      return;
    } else if (restoredDraft.current !== newDraftKey && drafts.read(newDraftKey) !== "") return;
    drafts.keep(newDraftKey, prompt, composerMode, projectId);
  }, [composerMode, drafts, newDraftKey, projectId, prompt]);
  // A prompt link's provider/model applies only to that draft and never mutates
  // the person's remembered model in shared placement state.
  const linkedModel = useMemo(
    () =>
      linkedModelOptionId === undefined
        ? undefined
        : models.options.find((option) => option.id === linkedModelOptionId),
    [linkedModelOptionId, models.options],
  );
  const effectiveModelOptionId = linkedModel !== undefined ? linkedModel.id : modelOptionId;
  const effectiveSelectedModel = linkedModel ?? selectedModel;
  const effectiveModelOptionValues = useMemo(
    () =>
      linkedModel !== undefined
        ? keepDeclaredModelOptionValues(linkedModel.settings, linkedModelOptionValues)
        : modelOptionValues,
    [linkedModel, linkedModelOptionValues, modelOptionValues],
  );
  const linkedReasoningLabel =
    linkedModel === undefined
      ? undefined
      : chosenReasoningLabel(linkedModel.settings, effectiveModelOptionValues);
  const effectiveModelLabel =
    linkedModel !== undefined
      ? linkedReasoningLabel === undefined
        ? linkedModel.label
        : `${linkedModel.label} · ${linkedReasoningLabel}`
      : modelLabel;
  const setEffectiveModelOptionValue = useCallback(
    (optionId: string, value: string | undefined) => {
      setPendingRetry(undefined);
      if (linkedModel !== undefined) {
        setLinkedModelOptionValues((previous) => {
          const rest = Object.fromEntries(
            Object.entries(previous).filter(([id]) => id !== optionId),
          );
          return value === undefined ? rest : { ...rest, [optionId]: value };
        });
        return;
      }
      setModelOptionValue(optionId, value);
    },
    [linkedModel, setModelOptionValue],
  );
  const usingScratch =
    composerMode === THREAD_ROUTE.folder && projectId === NO_PROJECT_OPTION_ID && canStartScratch;
  const attachmentMode = usingScratch ? THREAD_ROUTE.checkout : composerMode;
  const attachmentOffer = useMemo(
    () =>
      waits && effectiveSelectedModel === undefined
        ? mobileModeAttachmentOffer(attachmentMode)
        : mobileAttachmentOffer(attachmentMode, effectiveSelectedModel),
    [attachmentMode, effectiveSelectedModel, waits],
  );
  const [attachOpen, setAttachOpen] = useState(false);
  const openInsertRef = useRef<(() => void) | null>(null);
  const [promptLinkNotice, setPromptLinkNotice] = useState<string>();
  useEffect(() => {
    if (promptLinkNotice === undefined) return;
    const timer = setTimeout(() => setPromptLinkNotice(undefined), PROMPT_LINK_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [promptLinkNotice]);
  const firstFiles = useNewThreadAttachments({
    mode: attachmentMode,
    offer: attachmentOffer,
    onError: setComposerError,
    waits,
  });
  const draftFiles = useDraftAttachments(drafts, newDraftKey, firstFiles.held);
  const clearDraftFiles = draftFiles.clear;
  const missingFiles = useRef(draftFiles.missing);
  missingFiles.current = draftFiles.missing;
  const checkoutRetry =
    pendingRetry !== undefined &&
    pendingRetry.pairing === pairing &&
    pendingRetry.projectId === retryProjectId &&
    pendingRetry.attachmentIds.length === firstFiles.held.length &&
    pendingRetry.attachmentIds.every((id, index) => firstFiles.held[index]?.id === id)
      ? pendingRetry
      : undefined;
  const terminalForDraft = checkoutRetry?.terminalSession ?? selectedTerminalSession;
  const requestCheckoutReview = useCallback((proposal: MobileCheckoutProposal) => {
    return new Promise<MobileCheckoutFields | undefined>((resolve) => {
      checkoutResolver.current?.(undefined);
      checkoutResolver.current = resolve;
      setCheckoutProposal(proposal);
    });
  }, []);

  const finishCheckoutReview = useCallback((fields: MobileCheckoutFields | undefined) => {
    const resolve = checkoutResolver.current;
    checkoutResolver.current = undefined;
    setCheckoutProposal(undefined);
    resolve?.(fields);
  }, []);

  useEffect(
    () => () => {
      checkoutResolver.current?.(undefined);
      checkoutResolver.current = undefined;
    },
    [],
  );

  useEffect(() => {
    setSelectedTerminalSession(undefined);
    setSessionPickerOpen(false);
  }, [placementTransport]);
  const reached =
    staleGate.allowProductMutations &&
    placementTransport !== undefined &&
    placementAccessReason === undefined;
  const composerEditable = reached || waits;
  const appendToDraft = useCallback((text: string) => {
    setPrompt((draft) => appendTranscript(HOME_TYPED_SCOPE, draft, text));
    setPendingRetry(undefined);
  }, []);
  const voice = useVoiceDictation({
    transport:
      environment.kind === "mock" && environment.offlineDemo ? undefined : placementTransport,
    editable: reached && !creating,
    appendToDraft,
  });
  useEffect(() => {
    const request = projectRequestGuard.begin();
    setFolderProjects([]);
    setCheckoutProjects([]);
    setProjectsRead("no");
    if (placementTransport === undefined) {
      return () => projectRequestGuard.invalidate();
    }
    let cancelled = false;
    let failed = false;
    const unread = () => {
      failed = true;
      return [];
    };
    void Promise.all([
      fetchMobileFolderProjects(placementTransport).catch(unread),
      fetchMobileCheckoutProjects(placementTransport).catch(unread),
    ]).then(([allFolderProjects, allCheckoutProjects]) => {
      if (cancelled || !projectRequestGuard.isCurrent(request)) return;
      // Scratch folders belong to their own threads and stay hidden from Project pickers.
      const nextFolderProjects = allFolderProjects.filter(
        (project) => project.origin !== "scratch",
      );
      setFolderProjects(nextFolderProjects);
      setCheckoutProjects(allCheckoutProjects.filter((project) => project.origin !== "scratch"));
      projectsHost.current = placementTransport.hostId;
      setProjectsRead(failed ? "failed" : "read");
    });
    return () => {
      cancelled = true;
      projectRequestGuard.invalidate();
    };
  }, [placementTransport, projectReads, projectRequestGuard]);

  const creatingRef = useRef(creating);
  creatingRef.current = creating;
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const composerModeRef = useRef(composerMode);
  composerModeRef.current = composerMode;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const todoSourceRef = useRef(todoSource);
  todoSourceRef.current = todoSource;
  const pullRequestSourceRef = useRef(pullRequestSource);
  pullRequestSourceRef.current = pullRequestSource;
  const issueSourceRef = useRef(issueSource);
  issueSourceRef.current = issueSource;
  const linkedModelOptionIdRef = useRef(linkedModelOptionId);
  linkedModelOptionIdRef.current = linkedModelOptionId;
  const linkedModelOptionValuesRef = useRef(linkedModelOptionValues);
  linkedModelOptionValuesRef.current = linkedModelOptionValues;
  const linkedBranchRef = useRef(linkedBranch);
  linkedBranchRef.current = linkedBranch;
  const heldAttachmentsRef = useRef(firstFiles.held);
  heldAttachmentsRef.current = firstFiles.held;

  const takeAll = firstFiles.takeAll;
  const captureCurrentDraft = useCallback((): RetainedNewThreadDraft | undefined => {
    const currentPrompt = promptRef.current;
    const currentAttachments = takeAll();
    clearDraftFiles();
    if (
      currentPrompt.trim().length === 0 &&
      currentAttachments.length === 0 &&
      missingFiles.current.length === 0
    )
      return undefined;
    const mode = composerModeRef.current;
    const retainedProjectId = checkoutRetry?.projectId ?? projectIdRef.current;
    return {
      id: globalThis.crypto.randomUUID(),
      mode,
      hostId: checkoutRetry === undefined ? hostId : retryHostId,
      prompt: currentPrompt,
      ...(retainedProjectId === undefined ? {} : { projectId: retainedProjectId }),
      attachments: currentAttachments,
      missingFiles: missingFiles.current,
      ...(checkoutRetry === undefined ? {} : { checkoutRetry }),
      ...(linkedModelOptionIdRef.current === undefined
        ? {}
        : {
            linkedModelOptionId: linkedModelOptionIdRef.current,
            ...(Object.keys(linkedModelOptionValuesRef.current).length === 0
              ? {}
              : { linkedModelOptionValues: { ...linkedModelOptionValuesRef.current } }),
          }),
      ...(linkedBranchRef.current === undefined ? {} : { linkedBranch: linkedBranchRef.current }),
      ...(todoSourceRef.current === undefined ? {} : { todoSource: todoSourceRef.current }),
      ...(pullRequestSourceRef.current === undefined
        ? {}
        : { pullRequestSource: pullRequestSourceRef.current }),
      ...(issueSourceRef.current === undefined ? {} : { issueSource: issueSourceRef.current }),
    };
  }, [takeAll, hostId, checkoutRetry, retryHostId, clearDraftFiles]);

  const retainCurrentDraft = useCallback(() => {
    const saved = captureCurrentDraft();
    if (saved !== undefined) setRetainedDrafts((current) => [saved, ...current]);
  }, [captureCurrentDraft]);

  useEffect(() => {
    // Wait for the paired list before opening the draft. If no computer is available,
    // open it without a folder and explain why sending is unavailable.
    const ready = projectsRead !== "no" || (placementTransport === undefined && hostsLoaded);
    if (todoStart === undefined || !ready || creatingRef.current) return;
    retainCurrentDraft();
    setSelectedTerminalSession(undefined);
    setStartAsCoordinator(false);
    setLinkedModelOptionValues({});
    const draft = mobileTodoStartDraft(todoStart, {
      hostId: placementTransport?.hostId ?? "",
      folderProjects,
      checkoutProjects,
    });
    setPrompt(draft.prompt);
    setSelection({
      mode: draft.mode,
      hostId: placementTransport?.hostId,
      projectId: draft.projectId,
    });
    setTodoSource({
      todoId: String(todoStart.id),
      ...(draft.projectId === undefined ? {} : { projectId: draft.projectId }),
    });
    setPullRequestSource(undefined);
    setIssueSource(undefined);
    setLinkedModelOptionId(undefined);
    setLinkedBranch(undefined);
    setPendingPromptHints(undefined);
    setComposerError(projectsRead === "failed" ? MOBILE_COPY.todoStartProjectsUnread : undefined);
    setPendingRetry(undefined);
    openPage();
    onTodoStartOpened?.();
  }, [
    checkoutProjects,
    hostsLoaded,
    onTodoStartOpened,
    openPage,
    placementTransport,
    projectsRead,
    creating,
    retainCurrentDraft,
    todoStart,
    folderProjects,
  ]);
  const selectedFolderProject = folderProjects.find((project) => project.projectId === projectId);
  const selectedCheckoutProject = checkoutProjects.find(
    (project) => project.projectId === projectId,
  );
  const requestedWorkspace = checkoutRetry?.workspace ?? checkoutWorkspace;
  const effectiveWorkspace =
    selectedCheckoutProject === undefined || selectedCheckoutProject.onServer === true
      ? undefined
      : (requestedWorkspace ?? mobileCheckoutProjectWorkspace(selectedCheckoutProject));
  // The link is sent once the host answered with the thread, before the person
  // reads it; a list that refuses or cannot be reached leaves the thread as it is.
  const linkTodo = async (todoId: string, row: MobileInboxRow) => {
    const thread: MobileStartedThread = {
      hostId: row.hostId,
      threadId: row.threadId,
      mode: row.mode,
    };
    let linked = false;
    if (transport !== undefined) {
      try {
        const result = await changeMobileTodos(transport, mobileTodoLinkCommand(todoId, thread));
        linked = result.status === "loaded";
      } catch {
        linked = false;
      }
    }
    onTodoLinked?.(todoId, thread, linked);
  };

  /** Keeps the draft, with its files, for the computer to start when it is back. */
  const keepThread = async (mode: ThreadRoute) => {
    if (outbox === undefined || placementTransport === undefined) return;
    const project =
      mode === THREAD_ROUTE.checkout ? selectedCheckoutProject : selectedFolderProject;
    const wanted = newThreadToWait(
      {
        mode,
        ownFolder: usingScratch,
        project:
          project === undefined
            ? undefined
            : { projectId: project.projectId, name: formatScreenshotSafeLabel(project.name) },
        model: effectiveSelectedModel,
        modelOptionValues: effectiveModelOptionValues,
        workspace: effectiveWorkspace,
        needsComputer: {
          terminal: terminalForDraft !== undefined,
          coordinator: startAsCoordinator,
          check: mode === THREAD_ROUTE.checkout && checkoutChecked,
          branch: mode === THREAD_ROUTE.checkout && linkedBranch !== undefined,
          todo: todoSource !== undefined,
          issue: mode === THREAD_ROUTE.checkout && issueSource !== undefined,
          unanswered: checkoutRetry !== undefined,
        },
      },
      () => globalThis.crypto.randomUUID(),
    );
    if (wanted.status === "refused") {
      setComposerError(
        mode !== THREAD_ROUTE.text &&
          !usingScratch &&
          project === undefined &&
          projectsRead !== "read"
          ? WAITING_FILES_COPY.noProjects
          : wanted.why,
      );
      return;
    }
    const outgoing = prompt;
    const files = [...firstFiles.held];
    creatingRef.current = true;
    setCreating(true);
    setComposerError(undefined);
    try {
      const refused = await firstFiles.whileKept(() =>
        outbox.keepWithFiles(
          {
            id: globalThis.crypto.randomUUID(),
            hostId: placementTransport.hostId,
            mode: wanted.mode,
            threadId: wanted.threadId,
            text: outgoing.trim(),
            writtenAt: new Date().toISOString(),
            ...typedClaimFor(HOME_TYPED_SCOPE, outgoing),
            start: wanted.start,
          },
          heldToWait(files),
        ),
      );
      if (refused !== undefined) {
        setComposerError(refused === "" ? undefined : refused);
        return;
      }
      for (const file of files) firstFiles.remove(file.id);
      if (promptRef.current === outgoing) setPrompt("");
      // Said to the kept draft as well: a page that closed meanwhile has no
      // prompt left to clear, and its words would come back to be sent twice.
      if (newDraftKey !== undefined && drafts.read(newDraftKey) === outgoing)
        drafts.sent(newDraftKey, outgoing);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setPullRequestSource(undefined);
      setDraftNotice(
        WAITING_FILES_COPY.newThreadWaits(placementLabel ?? MOBILE_COPY.newThreadNoComputer),
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const createThread = async (mode: ThreadRoute) => {
    if (creatingRef.current || draftFiles.missing.length > 0) return;
    if (waits) {
      await keepThread(mode);
      return;
    }
    // Capture the prompt, attachments, and draft-scoped overrides synchronously
    // before any await so no concurrent draft action can mutate an outgoing send.
    const outgoingPrompt = prompt;
    const sent = () => {
      firstFiles.sent();
      if (newDraftKey !== undefined && drafts.read(newDraftKey) === outgoingPrompt)
        drafts.sent(newDraftKey, outgoingPrompt);
      if (promptRef.current === outgoingPrompt) setPrompt("");
    };
    const outgoingAttachments = [...firstFiles.held];
    const outgoingLinkedModel = linkedModel;
    const outgoingSelectedModel = effectiveSelectedModel;
    const outgoingModelOptionValues = effectiveModelOptionValues;
    const outgoingLinkedBranch = linkedBranch;
    // The claim is of the text pressed Start on, read before anything is awaited.
    const typedClaim = typedClaimFor(HOME_TYPED_SCOPE, outgoingPrompt);
    // Read before the create awaits: a Start pressed meanwhile is another draft.
    // The link goes out once the host has made the thread, before its first
    // turn, so a turn that fails still leaves a linked thread, and the source is
    // spent then so a resend of the same draft does not link a second thread.
    let source = todoSource;
    const started = (row: MobileInboxRow) => {
      if (source === undefined) return;
      const todoId = source.todoId;
      source = undefined;
      setTodoSource(undefined);
      void linkTodo(todoId, row);
    };
    if (placementTransport === undefined) {
      setComposerError(MOBILE_COPY.pairBeforeCreate);
      return;
    }
    if (!staleGate.allowProductMutations) {
      setComposerError(staleGate.message);
      return;
    }
    if (placementAccessReason !== undefined) {
      setComposerError(placementAccessReason);
      return;
    }
    if (checkoutRetry !== undefined) {
      const originalOptions = Object.entries(checkoutRetry.modelOptionValues);
      if (
        checkoutRetry.modelOptionId !== outgoingSelectedModel?.id ||
        originalOptions.length !== Object.keys(outgoingModelOptionValues).length ||
        originalOptions.some(([id, value]) => outgoingModelOptionValues[id] !== value)
      ) {
        setComposerError(t("Those model settings are unavailable. Choose a model to start again."));
        return;
      }
    }
    // An older host may create a folder without a checkout. Upload to the binding it returned.
    const attachFor = (destination: ThreadRoute) =>
      outgoingAttachments.length === 0
        ? undefined
        : (threadId: string) =>
            firstFiles.upload(placementTransport, threadId, outgoingAttachments, destination);
    creatingRef.current = true;
    setCreating(true);
    setComposerError(undefined);
    let scratchCheckout: MobileCheckoutProjectOption | undefined;
    try {
      let targetFolderProject = selectedFolderProject;
      if (usingScratch) {
        const words = outgoingPrompt.trim();
        if (!words || new TextEncoder().encode(words).byteLength > MAX_CODE_OPERATION_TEXT_BYTES) {
          setComposerError(t("Enter a message of up to 64 KiB before starting a thread."));
          return;
        }
        if (outgoingSelectedModel === undefined) {
          setComposerError(t("Choose a model from your computer before starting a thread."));
          return;
        }
        if (checkoutRetry?.scratch !== undefined) {
          scratchCheckout = checkoutRetry.scratch;
        } else {
          const created = await createMobileScratchProject(placementTransport, {
            title: outgoingPrompt,
            projectType: THREAD_ROUTE.checkout,
          });
          if (created.status === "refused") {
            setComposerError(created.message);
            return;
          }
          if ("root" in created.project) scratchCheckout = created.project;
          else targetFolderProject = created.project;
        }
      }
      if (mode === THREAD_ROUTE.checkout || scratchCheckout !== undefined) {
        const project = scratchCheckout ?? selectedCheckoutProject;
        if (project === undefined) {
          setComposerError(MOBILE_COPY.chooseAvailableProject);
          return;
        }
        if (outgoingSelectedModel === undefined) {
          setComposerError(t("Choose a model from your computer before starting a thread."));
          return;
        }
        const withLinkedBranch = (proposal: MobileCheckoutProposal) =>
          outgoingLinkedBranch === undefined
            ? proposal
            : { ...proposal, proposedBaseBranch: outgoingLinkedBranch };
        const attach = attachFor(THREAD_ROUTE.checkout);
        const row = await createMobileCheckoutThreadWithFirstTurn({
          transport: placementTransport,
          prompt: outgoingPrompt,
          ...typedClaim,
          project,
          providerInstanceId: outgoingSelectedModel.providerInstanceId,
          modelId: outgoingSelectedModel.modelId,
          ...(Object.keys(outgoingModelOptionValues).length === 0
            ? {}
            : { modelOptionValues: outgoingModelOptionValues }),
          ...(scratchCheckout !== undefined || requestedWorkspace === undefined
            ? {}
            : { workspace: requestedWorkspace }),
          ...(!isOwner ||
          scratchCheckout !== undefined ||
          terminalForDraft === undefined ||
          project.onServer === true
            ? {}
            : { terminalSession: terminalForDraft.request }),
          ...(scratchCheckout === undefined && startAsCoordinator && isOwner
            ? { coordinator: true }
            : {}),
          reviewCheckout: async (proposal) => {
            const checkout = withLinkedBranch(proposal);
            if (
              (scratchCheckout === undefined && checkoutChecked) ||
              validateCheckoutFields(checkout) !== undefined
            ) {
              return requestCheckoutReview(checkout);
            }
            return checkout;
          },
          ...(issueSource?.hostId === placementTransport.hostId
            ? { issue: issueSource.issue }
            : {}),
          onCreated: started,
          ...(attach === undefined ? {} : { attach }),
          ...(checkoutRetry === undefined ? {} : { retry: checkoutRetry.retry }),
        });
        sent();
        // A restored draft has no upload record here. Reconciliation can confirm
        // the original turn without calling attach again.
        if (checkoutRetry !== undefined) {
          for (const file of outgoingAttachments) firstFiles.remove(file.id);
        }
        setLinkedModelOptionId(undefined);
        setLinkedModelOptionValues({});
        setLinkedBranch(undefined);
        setPendingRetry(undefined);
        setStartAsCoordinator(false);
        setSelectedTerminalSession(undefined);
        setPullRequestSource(undefined);
        setIssueSource(undefined);
        void refresh();
        onOpenThread(row);
        return;
      }
      if (mode === THREAD_ROUTE.folder) {
        if (outgoingSelectedModel === undefined) {
          setComposerError(t("Choose a model from your computer before starting a thread."));
          return;
        }
        if (targetFolderProject === undefined) {
          setComposerError(MOBILE_COPY.chooseAvailableProject);
          return;
        }
        const attach = attachFor(THREAD_ROUTE.folder);
        const row = await createMobileFolderThreadWithFirstTurn({
          transport: placementTransport,
          prompt: outgoingPrompt,
          ...typedClaim,
          projectId: targetFolderProject.projectId,
          providerInstanceId: outgoingSelectedModel.providerInstanceId,
          modelId: outgoingSelectedModel.modelId,
          ...(Object.keys(outgoingModelOptionValues).length === 0
            ? {}
            : { modelOptionValues: outgoingModelOptionValues }),
          bindingRevisionId: targetFolderProject.bindingRevisionId,
          ...(selectedTerminalSession === undefined ||
          usingScratch ||
          targetFolderProject.onServer === true
            ? {}
            : { terminalSession: selectedTerminalSession.request }),
          ...(startAsCoordinator && isOwner && !usingScratch ? { coordinator: true } : {}),
          onCreated: started,
          ...(attach === undefined ? {} : { attach }),
        });
        sent();
        setLinkedModelOptionId(undefined);
        setLinkedModelOptionValues({});
        setLinkedBranch(undefined);
        setStartAsCoordinator(false);
        setSelectedTerminalSession(undefined);
        void refresh();
        onOpenThread(row);
        return;
      }
      const row = await createFolderlessThread(
        outgoingPrompt,
        started,
        typedClaim.typedByPerson,
        attachFor(THREAD_ROUTE.text),
        outgoingLinkedModel === undefined
          ? undefined
          : {
              providerInstanceId: outgoingLinkedModel.providerInstanceId,
              modelId: outgoingLinkedModel.modelId,
              ...(Object.keys(outgoingModelOptionValues).length === 0
                ? {}
                : { modelOptionValues: outgoingModelOptionValues }),
            },
      );
      sent();
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      void refresh();
      onOpenThread(row);
    } catch (cause) {
      if (
        cause instanceof MobileCheckoutCreationFailure &&
        pairing !== undefined &&
        outgoingSelectedModel !== undefined &&
        promptRef.current === outgoingPrompt
      ) {
        setPendingRetry({
          retry: cause.retry,
          pairing,
          ...(scratchCheckout === undefined ? {} : { scratch: scratchCheckout }),
          projectId,
          attachmentIds: outgoingAttachments.map((file) => file.id),
          modelOptionId: outgoingSelectedModel.id,
          modelOptionValues: outgoingModelOptionValues,
          workspace: scratchCheckout === undefined ? effectiveWorkspace : undefined,
          checked: checkoutChecked,
          coordinator: startAsCoordinator,
          terminalSession: terminalForDraft,
        });
      }
      setComposerError(
        cause instanceof MobileInboxFailure ? cause.message : MOBILE_COPY.newThreadFailed,
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const canStartWithoutFolder =
    !canStartScratch &&
    hostId !== undefined &&
    placementAccessReason === undefined &&
    !issueSource &&
    !pullRequestSource &&
    !todoSource;
  const offeredProjects = [...checkoutProjects, ...folderProjects];
  const projectChoices = [
    ...(canStartScratch ? [{ id: NO_PROJECT_OPTION_ID, label: MOBILE_COPY.noProjectOption }] : []),
    ...offeredProjects
      .map((project) => {
        const duplicate = offeredProjects.some(
          (other) => other !== project && other.name === project.name,
        );
        const path =
          "root" in project
            ? project.root.split(/[\\/]/).filter(Boolean).slice(-2).join("/")
            : undefined;
        return {
          id: project.projectId,
          label: formatScreenshotSafeLabel(project.name),
          ...(duplicate ? { detail: formatScreenshotSafeLabel(path || t("Shared project")) } : {}),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
  const chosenProject =
    composerMode === THREAD_ROUTE.checkout
      ? selectedCheckoutProject
      : composerMode === THREAD_ROUTE.folder
        ? selectedFolderProject
        : undefined;
  const terminalSessionProjectId =
    isOwner &&
    !usingScratch &&
    chosenProject !== undefined &&
    chosenProject.onServer !== true &&
    (composerMode === THREAD_ROUTE.folder || composerMode === THREAD_ROUTE.checkout)
      ? chosenProject.projectId
      : undefined;
  const cloudWakeNotice =
    chosenProject?.cloudMachine?.state === "suspended" ||
    chosenProject?.cloudMachine?.state === "suspending"
      ? t("This cloud computer is suspended and will wake when you start.")
      : undefined;

  const openNewThread = useCallback(() => {
    // Back only hid this send. Keep it intact even while its host is reconnecting.
    if (
      creatingRef.current ||
      checkoutRetry !== undefined ||
      (pendingRetry !== undefined && hostId === undefined)
    ) {
      openPage();
      return;
    }
    if (promptNow.current.trim().length === 0 && firstFiles.held.length === 0) {
      setSelection(undefined);
      setCheckoutWorkspace(undefined);
      setSelectedTerminalSession(undefined);
    }
    setStartAsCoordinator(false);
    setTodoSource(undefined);
    setPullRequestSource(undefined);
    setIssueSource(undefined);
    setLinkedModelOptionId(undefined);
    setLinkedModelOptionValues({});
    setLinkedBranch(undefined);
    setComposerError(undefined);
    setDraftNotice(undefined);
    setPendingPromptHints(undefined);
    setPendingRetry(undefined);
    openPage();
  }, [checkoutRetry, firstFiles.held.length, hostId, openPage, pendingRetry]);
  const startCheckoutThreadFromProject = useCallback(
    (source: { readonly hostId: string; readonly projectId: string }) => {
      if (creatingRef.current) return;
      retainCurrentDraft();
      setSelectedTerminalSession(undefined);
      setStartAsCoordinator(false);
      setPlacementHostId(source.hostId);
      setSelection({
        mode: THREAD_ROUTE.checkout,
        hostId: source.hostId,
        projectId: source.projectId,
      });
      // Add and Clone can complete without changing the selected computer.
      setProjectReads((count) => count + 1);
      setTodoSource(undefined);
      setPullRequestSource(undefined);
      setIssueSource(undefined);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      setCheckoutWorkspace(undefined);
      setPendingPromptHints(undefined);
      setPrompt("");
      setComposerError(undefined);
      setPendingRetry(undefined);
      openPage();
    },
    [openPage, retainCurrentDraft, setPlacementHostId],
  );
  const startCheckoutThreadFromPullRequest = useCallback(
    (source: PullRequestCheckoutThreadSource) => {
      if (creatingRef.current) return;
      retainCurrentDraft();
      setSelectedTerminalSession(undefined);
      setStartAsCoordinator(false);
      const forgeHost = source.host?.trim();
      const origin = forgeHost && forgeHost.length > 0 ? forgeHost : "github.com";
      const url =
        source.url ??
        `https://${origin}/${source.repositoryOwner}/${source.repositoryName}/pull/${source.number}`;
      const lines = [
        t`Work on pull request #${source.number}: ${source.title}`,
        url,
        t`Branch: ${source.headBranch} → ${source.baseBranch}`,
      ];
      setPlacementHostId(source.hostId);
      setSelection({
        mode: THREAD_ROUTE.checkout,
        hostId: source.hostId,
        projectId: source.projectId,
      });
      setTodoSource(undefined);
      setPullRequestSource({ number: source.number, projectId: source.projectId });
      setIssueSource(undefined);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      setPendingPromptHints(undefined);
      setPrompt(lines.join("\n"));
      setComposerError(undefined);
      setPendingRetry(undefined);
      openPage();
    },
    [openPage, retainCurrentDraft, setPlacementHostId],
  );
  const startCheckoutThreadFromIssue = useCallback(
    (source: IssueCheckoutThreadSource) => {
      if (creatingRef.current) return;
      retainCurrentDraft();
      setSelectedTerminalSession(undefined);
      setStartAsCoordinator(false);
      setPlacementHostId(source.hostId);
      setSelection({ mode: THREAD_ROUTE.checkout, hostId: source.hostId, projectId: undefined });
      setTodoSource(undefined);
      setPullRequestSource(undefined);
      setIssueSource(source);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      setDraftNotice(undefined);
      setPendingPromptHints(
        source.repository === undefined
          ? undefined
          : { mode: THREAD_ROUTE.checkout, hostId: source.hostId, repo: source.repository },
      );
      setPrompt(t`Work on ${source.reference}: ${source.title}`);
      setComposerError(undefined);
      setPendingRetry(undefined);
      openPage();
    },
    [openPage, retainCurrentDraft, setPlacementHostId],
  );
  const handledQuickActionKey = useRef(0);
  useEffect(() => {
    const key = props.quickActionNewThreadKey ?? 0;
    if (key === 0 || key === handledQuickActionKey.current) return;
    handledQuickActionKey.current = key;
    openNewThread();
  }, [openNewThread, props.quickActionNewThreadKey]);

  const applyPromptLink = useCallback(
    (link: MobilePromptLinkTarget, retainCurrent: boolean) => {
      if (creatingRef.current) return;
      if (retainCurrent) {
        retainCurrentDraft();
      } else {
        // Ensure no lingering attachments carry over into an incoming linked prompt.
        for (const file of firstFiles.takeAll()) {
          if (file.uri !== undefined) discardPickedCopy(file.uri);
        }
      }
      setSelection((current) => ({
        mode: link.mode,
        hostId,
        projectId:
          link.mode === THREAD_ROUTE.text
            ? undefined
            : (link.projectId ??
              (link.mode === THREAD_ROUTE.folder
                ? NO_PROJECT_OPTION_ID
                : current?.mode === THREAD_ROUTE.checkout && current.hostId === hostId
                  ? current.projectId
                  : undefined)),
      }));
      setStartAsCoordinator(false);
      setPrompt(link.prompt);
      setTodoSource(undefined);
      setPullRequestSource(undefined);
      setIssueSource(undefined);
      setSelectedTerminalSession(undefined);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setComposerError(undefined);
      setPendingRetry(undefined);
      const notices: string[] = [];
      if (link.removedHiddenChars > 0) {
        notices.push(
          link.removedHiddenChars === 1
            ? t`Removed ${String(link.removedHiddenChars)} hidden character from the linked prompt.`
            : t`Removed ${String(link.removedHiddenChars)} hidden characters from the linked prompt.`,
        );
      }
      if (link.mode === THREAD_ROUTE.checkout && link.branch !== undefined) {
        if (isValidBranchName(link.branch)) {
          setLinkedBranch(link.branch);
        } else {
          setLinkedBranch(undefined);
          notices.push(
            t(
              "The link named a branch Octant can't use, so the draft starts from your usual branch.",
            ),
          );
        }
      } else {
        setLinkedBranch(undefined);
      }
      setDraftNotice(notices.length > 0 ? notices.join(" ") : undefined);
      const hasHints =
        link.projectId !== undefined ||
        link.repo !== undefined ||
        link.provider !== undefined ||
        link.model !== undefined;
      setPendingPromptHints(
        hasHints
          ? {
              mode: link.mode,
              ...(link.projectId === undefined ? {} : { projectId: link.projectId }),
              ...(link.repo === undefined ? {} : { repo: link.repo }),
              ...(link.provider === undefined ? {} : { provider: link.provider }),
              ...(link.model === undefined ? {} : { model: link.model }),
            }
          : undefined,
      );
      setPendingPromptLink(undefined);
    },
    [retainCurrentDraft, firstFiles, hostId],
  );

  const restoreRetainedDraft = useCallback(
    (draftId: string) => {
      if (creatingRef.current) return;
      const target = retainedDraftsRef.current.find((entry) => entry.id === draftId);
      if (target === undefined) return;
      const displaced = captureCurrentDraft();
      setRetainedDrafts((current) => [
        ...(displaced === undefined ? [] : [displaced]),
        ...current.filter((entry) => entry.id !== draftId),
      ]);
      setPendingPromptLink(undefined);
      setPendingPromptHints(undefined);
      if (target.hostId !== undefined && target.hostId !== hostId)
        setPlacementHostId(target.hostId);
      setSelection({ mode: target.mode, hostId: target.hostId, projectId: target.projectId });
      const targetHost = hosts.find((host) => host.hostId === target.hostId);
      const retry =
        target.checkoutRetry?.pairing === retryPairing(targetHost)
          ? target.checkoutRetry
          : undefined;
      if (retry !== undefined) {
        setCheckoutWorkspace(retry.workspace);
        setCheckoutChecked(retry.checked);
      }
      setStartAsCoordinator(retry?.coordinator ?? false);
      setPrompt(target.prompt);
      if (targetHost && target.missingFiles.length) {
        drafts.keepAttachmentNames(
          `${targetHost.hostKeyFingerprint}:${targetHost.hostId}:new`,
          target.missingFiles,
        );
      }
      firstFiles.replaceAll(target.attachments);
      setLinkedModelOptionId(retry?.modelOptionId ?? target.linkedModelOptionId);
      setLinkedModelOptionValues(retry?.modelOptionValues ?? target.linkedModelOptionValues ?? {});
      setLinkedBranch(target.linkedBranch);
      setTodoSource(target.todoSource);
      setPullRequestSource(target.pullRequestSource);
      setIssueSource(target.issueSource);
      setSelectedTerminalSession(retry?.terminalSession);
      setComposerError(undefined);
      setDraftNotice(undefined);
      setPendingRetry(retry);
    },
    [captureCurrentDraft, drafts, firstFiles, hostId, hosts, setPlacementHostId],
  );

  // Edit in the Outbox: the thread comes back to the page it was written on.
  const editWaiting = async (message: WaitingMessage) => {
    if (outbox === undefined || creatingRef.current) return;
    const taken = await outbox.takeBack(message);
    if (taken === undefined) return;
    retainCurrentDraft();
    const start = taken.message.start ?? {};
    const { hostId: at, mode } = taken.message;
    setPendingPromptLink(undefined);
    setPendingPromptHints(undefined);
    if (at !== hostId) setPlacementHostId(at);
    setSelection({
      mode: start.ownFolder === true ? THREAD_ROUTE.folder : mode,
      hostId: at,
      projectId: start.ownFolder === true ? NO_PROJECT_OPTION_ID : start.projectId,
    });
    setCheckoutWorkspace(start.workspace);
    setCheckoutChecked(false);
    setStartAsCoordinator(false);
    setPrompt(taken.message.text);
    firstFiles.replaceAll(heldFromWaiting(taken.files));
    setLinkedModelOptionId(
      start.providerInstanceId === undefined || start.modelId === undefined
        ? undefined
        : encodeMobileModelOptionId(start.providerInstanceId, start.modelId),
    );
    setLinkedModelOptionValues(start.modelOptionValues ?? {});
    setLinkedBranch(undefined);
    setTodoSource(undefined);
    setPullRequestSource(undefined);
    setIssueSource(undefined);
    setSelectedTerminalSession(undefined);
    setDraftNotice(undefined);
    setPendingRetry(undefined);
    setComposerError(
      taken.gone.length === 0 ? undefined : WAITING_FILES_COPY.notBack(taken.gone.join(", ")),
    );
    openPage();
  };
  const editWaitingNow = useRef(editWaiting);
  editWaitingNow.current = editWaiting;
  const onEditStart = outbox?.onEditStart;
  useEffect(() => onEditStart?.((message) => void editWaitingNow.current(message)), [onEditStart]);

  const discardRetainedDraft = useCallback((draftId: string) => {
    if (creatingRef.current) return;
    const target = retainedDraftsRef.current.find((entry) => entry.id === draftId);
    if (target !== undefined) {
      for (const file of target.attachments) {
        if (file.uri !== undefined) discardPickedCopy(file.uri);
      }
    }
    setRetainedDrafts((current) => current.filter((entry) => entry.id !== draftId));
  }, []);

  useEffect(() => {
    if (promptLinkStart === undefined) return;
    const hasHints =
      promptLinkStart.projectId !== undefined ||
      promptLinkStart.repo !== undefined ||
      promptLinkStart.branch !== undefined ||
      promptLinkStart.provider !== undefined ||
      promptLinkStart.model !== undefined;
    const hasFiles = heldAttachmentsRef.current.length > 0 || missingFiles.current.length > 0;
    const hasDraft = promptRef.current.trim().length > 0 || hasFiles;
    const sameText =
      composerModeRef.current === promptLinkStart.mode &&
      promptRef.current === promptLinkStart.prompt &&
      !hasFiles;
    // A link can replace the model or folder even when its text is identical.
    if (
      creatingRef.current ||
      (hasDraft && !sameText) ||
      (pendingRetry !== undefined && hasHints)
    ) {
      setPendingPromptLink(promptLinkStart);
    } else if (!sameText || hasHints) {
      applyPromptLink(promptLinkStart, false);
    }
    onPromptLinkOpened?.();
    openPage();
  }, [applyPromptLink, onPromptLinkOpened, openPage, pendingRetry, promptLinkStart]);

  useEffect(() => {
    if (pendingPromptHints === undefined) return;
    let next: PendingPromptHints = pendingPromptHints;
    let changed = false;

    if (next.projectId !== undefined || next.repo !== undefined) {
      if (next.mode === THREAD_ROUTE.text) {
        next = { ...next, projectId: undefined, repo: undefined };
        changed = true;
      } else if (
        projectsRead !== "no" &&
        (next.hostId === undefined || next.hostId === projectsHost.current)
      ) {
        if (
          next.projectId === undefined &&
          next.repo !== undefined &&
          next.mode === THREAD_ROUTE.checkout
        ) {
          const targetIdentity = normalizedRepositoryIdentity(next.repo);
          const matched =
            targetIdentity === undefined
              ? undefined
              : checkoutProjects.find(
                  (project) =>
                    project.connectedRepository !== undefined &&
                    normalizedRepositoryIdentity(
                      project.connectedRepository,
                      project.connectedRepositoryHost,
                    ) === targetIdentity,
                );
          if (matched !== undefined) {
            setSelection({ mode: THREAD_ROUTE.checkout, hostId, projectId: matched.projectId });
          } else if (checkoutProjects.length > 0) {
            const missingRepo = t(
              "This computer has no Project connected to that repository, so check the selected Project before starting.",
            );
            setDraftNotice((existing) =>
              existing === undefined ? missingRepo : `${existing} ${missingRepo}`,
            );
          }
        }
        next = { ...next, projectId: undefined, repo: undefined };
        changed = true;
      }
    }

    const modelsSettled = models.loaded === true || (!models.loading && models.options.length > 0);
    if ((next.provider !== undefined || next.model !== undefined) && modelsSettled) {
      const wantProvider = next.provider?.toLowerCase();
      const wantModel = next.model?.toLowerCase();
      const matchedModel = models.options.find((option) => {
        const providerOk =
          wantProvider === undefined ||
          option.providerInstanceId.toLowerCase() === wantProvider ||
          option.driverKind?.toLowerCase() === wantProvider ||
          option.detail.toLowerCase().includes(wantProvider);
        const modelOk =
          wantModel === undefined ||
          option.modelId.toLowerCase() === wantModel ||
          option.label.toLowerCase().includes(wantModel);
        return providerOk && modelOk;
      });
      if (matchedModel !== undefined) {
        setLinkedModelOptionId(matchedModel.id);
        setLinkedModelOptionValues({});
      } else if (models.options.length > 0) {
        const unavailable = t(
          "The link asked for a model this computer doesn't offer here, so the draft uses your usual model.",
        );
        setDraftNotice((existing) =>
          existing === undefined ? unavailable : `${existing} ${unavailable}`,
        );
      }
      next = { ...next, provider: undefined, model: undefined };
      changed = true;
    }

    if (changed) {
      const hasRemaining =
        next.projectId !== undefined ||
        next.repo !== undefined ||
        next.provider !== undefined ||
        next.model !== undefined;
      setPendingPromptHints(hasRemaining ? next : undefined);
    }
  }, [
    checkoutProjects,
    hostId,
    models.loaded,
    models.loading,
    models.options,
    pendingPromptHints,
    projectsRead,
  ]);
  const value = useMemo<NewThread>(
    () => ({
      openNewThread,
      startCheckoutThreadFromProject,
      startCheckoutThreadFromPullRequest,
      startCheckoutThreadFromIssue,
      accessReason: placementAccessReason,
      staleReason:
        placementTransport === undefined || staleGate.allowProductMutations || waits
          ? undefined
          : staleGate.message,
    }),
    [
      openNewThread,
      placementAccessReason,
      placementTransport,
      staleGate,
      startCheckoutThreadFromIssue,
      startCheckoutThreadFromProject,
      startCheckoutThreadFromPullRequest,
      waits,
    ],
  );

  const page: NewThreadPage = {
    inserts: composerInserts?.(placementTransport, standing, undefined, focus),
    openInsertRef,
    providerDirectory: models.providerDirectory,
    agentMentionScope:
      usingScratch || composerMode === THREAD_ROUTE.text
        ? { mode: attachmentMode }
        : chosenProject && !chosenProject.onServer
          ? { mode: composerMode, projectId: chosenProject.projectId }
          : undefined,
    typedScope: HOME_TYPED_SCOPE,
    mode: composerMode,
    prompt,
    creating,
    editable: composerEditable,
    draftNotice: draftNotice ?? cloudWakeNotice,
    promptLinkNotice,
    error: composerError,
    modelLabel:
      waits && effectiveSelectedModel === undefined
        ? WAITING_FILES_COPY.usualModel
        : effectiveModelLabel,
    modelDriverKind: effectiveSelectedModel?.driverKind,
    slashCommands: effectiveSelectedModel?.commands,
    slashMentions: effectiveSelectedModel?.mentions,
    slashProviderLabel: effectiveSelectedModel?.detail,
    placementLabel,
    placementDisabledReason: waits
      ? WAITING_FILES_COPY.newThreadHint(placementLabel ?? MOBILE_COPY.newThreadNoComputer)
      : placementDisabledReason,
    waits,
    projectLabel: usingScratch ? MOBILE_COPY.noProjectOption : chosenProject?.name,
    projects: projectChoices,
    canStartWithoutFolder,
    selectedProjectId: usingScratch ? NO_PROJECT_OPTION_ID : chosenProject?.projectId,
    hosts: hosts.map((host) => ({ id: host.hostId, label: host.label })),
    // The person's choice, also while that computer is out of reach, so the
    // menu stays to choose another.
    selectedHostId: placementHostId ?? placementTransport?.hostId,
    voice,
    sourceIssue:
      issueSource &&
      !todoSource &&
      !pullRequestSource &&
      composerMode === THREAD_ROUTE.checkout &&
      issueSource.hostId === placementTransport?.hostId &&
      selectedCheckoutProject?.onServer !== true
        ? sourceIssueRoute(issueSource)
        : undefined,
    sourceLabel:
      todoSource !== undefined
        ? MOBILE_COPY.todoSource
        : pullRequestSource !== undefined
          ? MOBILE_COPY.pullRequestSourceLabel(pullRequestSource.number)
          : issueSource !== undefined &&
              composerMode === THREAD_ROUTE.checkout &&
              issueSource.hostId === placementTransport?.hostId &&
              selectedCheckoutProject?.onServer !== true
            ? ISSUES_COPY.sourceLabel(issueSource.reference)
            : undefined,
    onRemoveSource: () => {
      setTodoSource(undefined);
      setPullRequestSource(undefined);
      if (issueSource !== undefined) {
        // The first send named the issue, so what is left is another thread.
        setIssueSource(undefined);
        setPendingRetry(undefined);
      }
    },
    onChangePrompt: (next) => {
      setPrompt(next);
      if (next !== prompt) setPendingRetry(undefined);
    },
    attachments: {
      held: firstFiles.held,
      progress: firstFiles.progress,
      missing: {
        names: draftFiles.missing,
        onReattach:
          composerEditable && !creating && attachmentOffer.sources.length > 0
            ? () => setAttachOpen(true)
            : undefined,
        onForget: draftFiles.forget,
      },
      onRemove: (id) => {
        draftFiles.remove(id);
        firstFiles.remove(id);
        setPendingRetry(undefined);
      },
      onPressAttach: composerEditable ? () => setAttachOpen(true) : undefined,
    },
    checkout:
      composerMode !== THREAD_ROUTE.checkout || selectedCheckoutProject === undefined
        ? undefined
        : {
            workspace: effectiveWorkspace ?? "current-checkout",
            allowsWorkspaceChoice: selectedCheckoutProject.onServer !== true,
            checked: checkoutChecked,
            onSelectWorkspace: (workspace) => {
              setCheckoutWorkspace(workspace);
              setPendingRetry(undefined);
            },
            onSelectChecked: (checked) => {
              setCheckoutChecked(checked);
              setPendingRetry(undefined);
            },
          },
    ...(terminalSessionProjectId === undefined
      ? {}
      : {
          terminalSession: {
            selectedTitle: terminalForDraft?.title,
            onOpenPicker: () => setSessionPickerOpen(true),
            onClear: () => {
              setSelectedTerminalSession(undefined);
              setPendingRetry(undefined);
            },
          },
        }),
    ...(isOwner &&
    !usingScratch &&
    chosenProject !== undefined &&
    (composerMode === THREAD_ROUTE.checkout || composerMode === THREAD_ROUTE.folder)
      ? {
          coordinator: {
            enabled: startAsCoordinator,
            onToggle: (enabled) => {
              setStartAsCoordinator(enabled);
              setPendingRetry(undefined);
            },
          },
        }
      : {}),
    ...(pendingPromptLink === undefined
      ? {}
      : {
          pendingPromptLink: {
            mode: pendingPromptLink.mode,
            prompt: pendingPromptLink.prompt,
            onReplace: () => applyPromptLink(pendingPromptLink, true),
            onKeep: () => setPendingPromptLink(undefined),
          },
        }),
    savedDrafts: retainedDrafts.map((entry) => ({
      id: entry.id,
      mode: entry.mode,
      prompt: entry.prompt,
      attachmentCount: entry.attachments.length + entry.missingFiles.length,
      onRestore: () => restoreRetainedDraft(entry.id),
      onDiscard: () => discardRetainedDraft(entry.id),
    })),
    ...(composerMode === THREAD_ROUTE.checkout && linkedBranch !== undefined
      ? {
          linkedBranch,
          onClearLinkedBranch: () => {
            if (creatingRef.current) return;
            setLinkedBranch(undefined);
            setPendingRetry(undefined);
          },
        }
      : {}),
    onPressModel: () => setModelOpen(true),
    onSelectHost: (nextHostId) => {
      if (creatingRef.current || nextHostId === hostId) return;
      setPendingPromptHints(undefined);
      setLinkedBranch(undefined);
      setSelectedTerminalSession(undefined);
      setCheckoutWorkspace(undefined);
      setStartAsCoordinator(false);
      setPendingRetry(undefined);
      setPlacementHostId(nextHostId);
    },
    onSelectProject: (nextProjectId) => {
      if (creatingRef.current || nextProjectId === projectId) return;
      const withoutFolder = canStartWithoutFolder && nextProjectId === WITHOUT_FOLDER_OPTION_ID;
      if (withoutFolder && composerMode === THREAD_ROUTE.text) return;
      const hasCheckout = checkoutProjects.some((project) => project.projectId === nextProjectId);
      if (
        !hasCheckout &&
        !folderProjects.some((project) => project.projectId === nextProjectId) &&
        !withoutFolder &&
        !(canStartScratch && nextProjectId === NO_PROJECT_OPTION_ID)
      )
        return;
      setPendingPromptHints((current) =>
        current === undefined
          ? undefined
          : current.provider !== undefined || current.model !== undefined
            ? { ...current, projectId: undefined, repo: undefined }
            : undefined,
      );
      setLinkedBranch(undefined);
      setSelection(
        withoutFolder
          ? { mode: THREAD_ROUTE.text, hostId, projectId: undefined }
          : {
              mode: hasCheckout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
              hostId,
              projectId: nextProjectId,
            },
      );
      setComposerError(undefined);
      setCheckoutWorkspace(undefined);
      if (withoutFolder || nextProjectId === NO_PROJECT_OPTION_ID) setStartAsCoordinator(false);
      setPendingRetry(undefined);
      setSelectedTerminalSession(undefined);
    },
    onProjectAdded: (project) => {
      if (creatingRef.current) return;
      setPendingPromptHints(undefined);
      setLinkedBranch(undefined);
      setSelection(project);
      setComposerError(undefined);
      setCheckoutWorkspace(undefined);
      setPendingRetry(undefined);
      setSelectedTerminalSession(undefined);
      if (project.hostId !== hostId) {
        setStartAsCoordinator(false);
        setPlacementHostId(project.hostId);
      }
      setProjectReads((count) => count + 1);
    },
    onRefreshHost: refreshPlacement,
    onSubmit: () => void createThread(composerMode),
    takesKeyboard,
  };

  const copyPromptLink = () => {
    const linkedProjectId = usingScratch ? undefined : chosenProject?.projectId;
    const url = buildMobilePromptDeepLink({
      mode: composerMode,
      prompt,
      ...(linkedProjectId === undefined ? {} : { projectId: linkedProjectId }),
    });
    Clipboard.setStringAsync(url).then(
      () => setPromptLinkNotice(MOBILE_COPY.promptLinkCopied),
      () => setPromptLinkNotice(MOBILE_COPY.promptLinkNotCopied),
    );
  };

  return (
    <Context.Provider value={value}>
      <PageContext.Provider value={page}>{props.children}</PageContext.Provider>
      <AttachSourceSheet
        onInsert={
          page.inserts && page.editable && !creating ? () => openInsertRef.current?.() : undefined
        }
        onClose={() => setAttachOpen(false)}
        onPasteImage={() => {
          setAttachOpen(false);
          void firstFiles.pasteImage();
        }}
        onSelect={(source) => {
          setAttachOpen(false);
          void firstFiles.pick(source);
        }}
        help={waits ? WAITING_FILES_COPY.sheetHelp : undefined}
        promptLink={{ disabled: prompt.trim().length === 0, onCopy: copyPromptLink }}
        sources={attachmentOffer.sources}
        visible={attachOpen}
      />
      <ModelPickerSheet
        modelPreferences={modelPreferences?.(placementTransport?.hostId)}
        onClose={() => setModelOpen(false)}
        onChangeValue={setEffectiveModelOptionValue}
        onSelect={(id) => {
          setPendingPromptHints((current) =>
            current === undefined
              ? undefined
              : current.projectId !== undefined || current.repo !== undefined
                ? { ...current, provider: undefined, model: undefined }
                : undefined,
          );
          setLinkedModelOptionId(undefined);
          setLinkedModelOptionValues({});
          setModelOptionId(id);
          // A model with settings keeps the sheet open so they can be set.
          if (
            selectableModelSettings(models.options.find((option) => option.id === id)?.settings)
              .length === 0
          ) {
            setModelOpen(false);
          }
          setPendingRetry(undefined);
        }}
        options={models.options.map((option) => ({
          id: option.id,
          label: option.label,
          detail: option.detail,
          providerInstanceId: option.providerInstanceId,
          providerLabel: option.detail,
          ...(option.driverKind === undefined ? {} : { driverKind: option.driverKind }),
        }))}
        selectedId={effectiveModelOptionId}
        settings={effectiveSelectedModel?.settings}
        values={effectiveModelOptionValues}
        visible={modelOpen}
      />
      <CheckoutSheet
        onClose={() => finishCheckoutReview(undefined)}
        onConfirm={finishCheckoutReview}
        proposal={checkoutProposal}
      />
      <TerminalSessionPickerSheet
        onClose={() => setSessionPickerOpen(false)}
        onSelect={(session: TerminalSessionSummary) => {
          setPendingRetry(undefined);
          setSelectedTerminalSession({
            request: {
              provider: session.provider,
              sessionId: session.sessionId,
              continuation: "text-handoff",
            },
            title: session.title,
          });
        }}
        projectId={terminalSessionProjectId}
        selectedSessionId={
          terminalForDraft === undefined ? undefined : String(terminalForDraft.request.sessionId)
        }
        transport={placementTransport}
        visible={sessionPickerOpen}
      />
    </Context.Provider>
  );
}

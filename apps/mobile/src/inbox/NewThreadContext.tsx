import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  createMobileCodeFromPrompt,
  createMobileScratchProject,
  createMobileWorkFromPrompt,
  fetchMobileCodeProjects,
  fetchMobileWorkProjects,
  keepDeclaredModelOptionValues,
  mobileAttachmentOffer,
  mobileCodeProjectWorkspace,
  MobileCodeCreationFailure,
  MobileInboxFailure,
  RESTRICTED_REMOTE_SESSION,
  type MobileCodeCreationRetry,
  type MobileCodeDeliveryTargetProposal,
  type MobileCodeProjectOption,
  type MobileInboxRow,
  type MobileWorkProjectOption,
} from "@octant/client-runtime";
import { changeMobileTodos } from "@octant/client-runtime/mobile-todo-client";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  decodeCodeDeliveryTarget,
  type CodeDeliveryOutcomeKind,
  type CodeDeliveryTarget,
  type CodeNewThreadWorkspace,
  type ProviderModelOptionValues,
  type ProviderSlashCommand,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { TerminalSessionSummary } from "@octant/client-runtime";
import type { Todo } from "@octant/contracts/todos";
import { isValidBranchName } from "@octant/domain/code-worktree-naming";
import { MOBILE_COPY } from "../copy";
import type { MobilePromptLinkTarget } from "../notifications/deepLinks";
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
import { CodeDeliveryTargetSheet } from "./CodeDeliveryTargetSheet";
import { validateCodeDeliveryTargetFields } from "./codeDeliveryTargetValidation";
import type { MobileCreateMode } from "./createModePresentation";
import { useMobileThreads } from "./MobileThreadsContext";
import { ThreadViewsContext } from "./useThreadViews";
import type { ComposerInserts } from "../ui/composerInserts";
import { createRequestGuard } from "./requestGuard";
import { chosenReasoningLabel, selectableModelSettings } from "./modelSettings";
import { usePlacement } from "./usePlacement";
import { discardPickedCopy } from "./thread/pickAttachment";
import { useNewThreadAttachments, type HeldAttachment } from "./useNewThreadAttachments";

/** Context passed when starting a Code thread from a pull request. */
export interface PullRequestCodeThreadSource {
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

/** The New thread page, which New opens from every place. */
export interface NewThread {
  readonly openNewThread: () => void;
  /** Opens the New thread page in Code mode pre-scoped to one pull request. */
  readonly startCodeThreadFromPullRequest: (source: PullRequestCodeThreadSource) => void;
  /** Why this computer takes no new thread from the phone; New is off while it stands. */
  readonly accessReason: string | undefined;
  /** What a new thread waits on besides access: a computer gone stale. */
  readonly staleReason: string | undefined;
}

/** The outcome a new Code thread works toward: one the person names, or one read from the message. */
export type NewCodeOutcome = CodeDeliveryOutcomeKind | "from-message";

/**
 * A new Code thread's delivery, chosen on the page before Send. It was asked
 * after Send in a sheet of five fields, one of them empty, so every Code
 * start from a phone meant typing a repository's owner and name (maintainer
 * request, 2026-11-30).
 */
export interface NewCodeDelivery {
  readonly workspace: CodeNewThreadWorkspace;
  /** False for Server Projects, which run directly in their bound folder without local worktrees. */
  readonly allowsWorkspaceChoice: boolean;
  readonly outcome: NewCodeOutcome;
  /** The branch and remote are shown for a check before the thread is made. */
  readonly checked: boolean;
  readonly onSelectWorkspace: (workspace: CodeNewThreadWorkspace) => void;
  readonly onSelectOutcome: (outcome: NewCodeOutcome) => void;
  readonly onSelectChecked: (checked: boolean) => void;
}

/**
 * What the New thread page shows and changes. The draft lives above the
 * pages, so it is the same draft wherever the page is opened from, and after
 * a fold or a resize swaps the phone's navigation for the workbench's.
 */
export interface PendingPromptLinkConfirmation {
  readonly mode: MobileCreateMode;
  readonly prompt: string;
  readonly onReplace: () => void;
  readonly onKeep: () => void;
}

export interface RetainedNewThreadDraftSummary {
  readonly id: string;
  readonly mode: MobileCreateMode;
  readonly prompt: string;
  readonly attachmentCount: number;
  readonly onRestore: () => void;
  readonly onDiscard: () => void;
}

interface RetainedNewThreadDraft {
  readonly id: string;
  readonly mode: MobileCreateMode;
  readonly prompt: string;
  readonly projectId?: string | undefined;
  readonly attachments: ReadonlyArray<HeldAttachment>;
  readonly linkedModelOptionId?: string | undefined;
  readonly linkedModelOptionValues?: ProviderModelOptionValues | undefined;
  readonly linkedBranch?: string | undefined;
  readonly todoSource?: { readonly todoId: string; readonly projectId?: string } | undefined;
  readonly pullRequestSource?: { readonly number: number; readonly projectId: string } | undefined;
}

interface PendingPromptHints {
  readonly mode: MobileCreateMode;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}

export interface NewThreadPage {
  readonly inserts: ComposerInserts | undefined;
  readonly mode: MobileCreateMode;
  readonly prompt: string;
  /** The draft the page holds, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly modelLabel: string;
  readonly modelDriverKind: string | undefined;
  /** The chosen model's provider commands, offered while the message begins with `/`. */
  readonly slashCommands: ReadonlyArray<ProviderSlashCommand> | undefined;
  readonly slashProviderLabel: string | undefined;
  readonly placementLabel: string | undefined;
  readonly projectLabel: string | undefined;
  /** The host is making the thread. */
  readonly creating: boolean;
  readonly editable: boolean;
  /** Calm notice for the current draft (e.g. hidden characters cleaned from a prompt link). */
  readonly draftNotice?: string | undefined;
  readonly error: string | undefined;
  /** The Projects this computer offers the chosen mode; a Chat has none. */
  readonly projects: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /** The paired computers a new thread may go to. */
  readonly hosts: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly selectedHostId: string | undefined;
  readonly selectedProjectId: string | undefined;
  readonly placementDisabledReason: string | undefined;
  /** Dictation through the host; absent while the host is not ready for it. */
  readonly voice: ComposerVoice | undefined;
  /** Where the draft came from ("From to-do"); removing it leaves an ordinary draft. */
  readonly sourceLabel: string | undefined;
  readonly onRemoveSource: () => void;
  readonly onChangePrompt: (value: string) => void;
  readonly onPressModel: () => void;
  readonly onSelectMode: (mode: MobileCreateMode) => void;
  readonly onSelectHost: (hostId: string) => void;
  readonly onSelectProject: (projectId: string) => void;
  readonly onRefreshHost: () => void;
  readonly onSubmit: () => void;
  /** The files the first message carries, and the way to add one where this mode takes them. */
  readonly attachments: {
    readonly held: ReadonlyArray<HeldAttachment>;
    readonly onRemove: (id: string) => void;
    /** Absent where the mode or the model takes none before the thread exists. */
    readonly onPressAttach: (() => void) | undefined;
  };
  /** What a new Code thread delivers and where it starts; absent in the other modes. */
  readonly delivery: NewCodeDelivery | undefined;
  /** Terminal session handoff for local Work/Code Projects; absent on Server Projects or restricted pairings. */
  readonly terminalSession?: {
    readonly selectedTitle: string | undefined;
    readonly onOpenPicker: () => void;
    readonly onClear: () => void;
  };
  /** Start this Code or Work thread as a Coordinator; absent for Chat, scratch Work, or restricted sessions. */
  readonly coordinator?: {
    readonly enabled: boolean;
    readonly onToggle: (enabled: boolean) => void;
  };
  /** Present when a prompt link arrived while an existing draft had unsent words or attachments. */
  readonly pendingPromptLink?: PendingPromptLinkConfirmation | undefined;
  /** Drafts displaced by confirming a linked prompt, available to restore or discard. */
  readonly savedDrafts: ReadonlyArray<RetainedNewThreadDraftSummary>;
  /** Explicit Code base branch supplied by a prompt link, shown visibly before sending. */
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

/** Sentinel id for starting a Work thread with its own host-created scratch folder. */
export const NO_PROJECT_OPTION_ID = "__octant_no_project__";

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
  /** Monotonic trigger from a Home Screen "New chat" quick action; opens the page without sending. */
  readonly quickActionNewChatKey?: number | undefined;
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
  const { refresh, drafts, modelPreferences, composerInserts } = useMobileThreads();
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
  const [selectedTerminalSession, setSelectedTerminalSession] = useState<
    { readonly request: TerminalSessionImportRequest; readonly title: string } | undefined
  >();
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
  const [composerMode, setComposerMode] = useState<MobileCreateMode>("chat");
  const [workProjects, setWorkProjects] = useState<ReadonlyArray<MobileWorkProjectOption>>([]);
  const [codeProjects, setCodeProjects] = useState<ReadonlyArray<MobileCodeProjectOption>>([]);
  const [workProjectId, setWorkProjectId] = useState<string | undefined>();
  const [codeProjectId, setCodeProjectId] = useState<string | undefined>();
  // Set once the Projects of the computer new threads go to are read, so a
  // Start picks its Project from them rather than from an empty list.
  // "failed" when either list could not be read: an empty list is then no
  // proof the to-do's Project is missing, so a Start says so instead.
  const [projectsRead, setProjectsRead] = useState<"no" | "read" | "failed">("no");
  // The to-do this draft came from; the host's create command carries nothing about it.
  // It also names the Project the Start chose, so a reload of the Projects (a
  // reconnect hands a new transport) keeps that Project rather than the first.
  const [todoSource, setTodoSource] = useState<
    { readonly todoId: string; readonly projectId?: string } | undefined
  >();
  const [pullRequestSource, setPullRequestSource] = useState<
    { readonly number: number; readonly projectId: string } | undefined
  >();
  const startedProjectId = useRef<string | undefined>(undefined);
  startedProjectId.current = todoSource?.projectId ?? pullRequestSource?.projectId;
  const [codeRetry, setCodeRetry] = useState<MobileCodeCreationRetry | undefined>();
  // The person's choices for the next Code thread; a Project's own habit
  // stands until they choose where it starts.
  const [codeWorkspace, setCodeWorkspace] = useState<CodeNewThreadWorkspace | undefined>();
  const [codeOutcome, setCodeOutcome] = useState<NewCodeOutcome>("from-message");
  const [codeChecked, setCodeChecked] = useState(false);
  const [startAsCoordinator, setStartAsCoordinator] = useState(false);
  const [deliveryTargetProposal, setDeliveryTargetProposal] = useState<
    MobileCodeDeliveryTargetProposal | undefined
  >();
  const projectRequestGuard = useRef(createRequestGuard()).current;
  const deliveryTargetResolver = useRef<
    ((target: CodeDeliveryTarget | undefined) => void) | undefined
  >(undefined);

  const {
    placementTransport,
    placementLabel,
    standing,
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
    createChat,
  } = usePlacement({ fallbackToFirstHost: false });
  // The unsent message, kept per computer with its mode. The trailing "new"
  // keeps it under the computer's prefix, which drops it with the computer, and
  // cannot meet a thread's own key.
  const draftHost = hosts.find((host) => host.hostId === placementTransport?.hostId);
  const newDraftKey =
    draftHost === undefined ? undefined : `${draftHost.hostKeyFingerprint}:${draftHost.hostId}:new`;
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
      if (mode !== undefined) setComposerMode(mode);
    };
    bringBack();
    return drafts.onChange(bringBack);
  }, [drafts, newDraftKey]);
  const keptDraftKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (newDraftKey === undefined) return;
    const before = keptDraftKey.current;
    keptDraftKey.current = newDraftKey;
    // The words went with the page to another computer; they are not kept twice.
    if (before !== undefined && before !== newDraftKey) drafts.keep(before, "");
    // Until the kept words are back, an empty page does not delete them; once
    // words were typed here, an empty page does.
    if (prompt !== "") {
      restoredDraft.current = newDraftKey;
      restoring.current = false;
    } else if (restoring.current) {
      // Writing the empty prompt now would delete the words and restart their 7 days.
      return;
    } else if (restoredDraft.current !== newDraftKey && drafts.read(newDraftKey) !== "") return;
    drafts.keep(newDraftKey, prompt, composerMode);
  }, [composerMode, drafts, newDraftKey, prompt]);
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
      setCodeRetry(undefined);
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
  const canStartScratchWork =
    standing !== undefined &&
    standing !== RESTRICTED_REMOTE_SESSION &&
    standing.actsAsHostPerson &&
    standing.accessLevel !== "read-only";
  // A Code thread's first turn starts inside its creation, with no moment to
  // hand it a file, so only Chat and Work offer one here.
  const attachmentMode = composerMode === "work" ? "work" : "chat";
  const attachmentOffer = useMemo(
    () => mobileAttachmentOffer(attachmentMode, effectiveSelectedModel),
    [attachmentMode, effectiveSelectedModel],
  );
  const [attachOpen, setAttachOpen] = useState(false);
  const firstFiles = useNewThreadAttachments({
    mode: attachmentMode,
    offer: attachmentOffer,
    onError: setComposerError,
  });
  const requestDeliveryTarget = useCallback((proposal: MobileCodeDeliveryTargetProposal) => {
    return new Promise<CodeDeliveryTarget | undefined>((resolve) => {
      deliveryTargetResolver.current?.(undefined);
      deliveryTargetResolver.current = resolve;
      setDeliveryTargetProposal(proposal);
    });
  }, []);

  // A start that asks nothing more takes the host's own branch, remote and
  // repository. Names the phone would refuse to send are the person's to
  // correct, so those still open the sheet.
  const confirmDeliveryAsShown = useCallback(
    async (proposal: MobileCodeDeliveryTargetProposal) => {
      const fields = {
        branchIntent: proposal.branchIntent,
        remoteName: proposal.remoteName,
        proposedBaseRepository: proposal.proposedBaseRepository,
        proposedBaseBranch: proposal.proposedBaseBranch,
      };
      if (validateCodeDeliveryTargetFields(fields) !== undefined)
        return requestDeliveryTarget(proposal);
      try {
        return decodeCodeDeliveryTarget({
          ...fields,
          outcomeKind: proposal.suggestedOutcomeKind,
          confirmedAt: new Date().toISOString(),
        });
      } catch {
        return requestDeliveryTarget(proposal);
      }
    },
    [requestDeliveryTarget],
  );

  const finishDeliveryTarget = useCallback((target: CodeDeliveryTarget | undefined) => {
    const resolve = deliveryTargetResolver.current;
    deliveryTargetResolver.current = undefined;
    setDeliveryTargetProposal(undefined);
    resolve?.(target);
  }, []);

  useEffect(
    () => () => {
      deliveryTargetResolver.current?.(undefined);
      deliveryTargetResolver.current = undefined;
    },
    [],
  );

  useEffect(() => {
    setCodeRetry(undefined);
    setSelectedTerminalSession(undefined);
    setSessionPickerOpen(false);
  }, [placementTransport]);
  const composerEditable =
    staleGate.allowProductMutations &&
    placementTransport !== undefined &&
    placementAccessReason === undefined;
  const appendToDraft = useCallback((text: string) => {
    setPrompt((draft) => appendTranscript(HOME_TYPED_SCOPE, draft, text));
    setCodeRetry(undefined);
  }, []);
  const voice = useVoiceDictation({
    transport:
      environment.kind === "mock" && environment.offlineDemo ? undefined : placementTransport,
    editable: composerEditable && !creating,
    appendToDraft,
  });
  useEffect(() => {
    const request = projectRequestGuard.begin();
    setWorkProjects([]);
    setCodeProjects([]);
    setWorkProjectId(undefined);
    setCodeProjectId(undefined);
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
      fetchMobileWorkProjects(placementTransport).catch(unread),
      fetchMobileCodeProjects(placementTransport).catch(unread),
    ]).then(([nextWorkRaw, nextCode]) => {
      if (cancelled || !projectRequestGuard.isCurrent(request)) return;
      // Scratch folders belong to their own threads and stay hidden from Project pickers.
      const nextWork = nextWorkRaw.filter((project) => project.origin !== "scratch");
      setWorkProjects(nextWork);
      setCodeProjects(nextCode);
      const started = startedProjectId.current;
      setWorkProjectId((current) =>
        nextWork.some((project) => project.projectId === started)
          ? started
          : current === NO_PROJECT_OPTION_ID
            ? current
            : nextWork.some((project) => project.projectId === current)
              ? current
              : (nextWork[0]?.projectId ??
                (canStartScratchWork ? NO_PROJECT_OPTION_ID : undefined)),
      );
      setCodeProjectId((current) =>
        nextCode.some((project) => project.projectId === started)
          ? started
          : nextCode.some((project) => project.projectId === current)
            ? current
            : nextCode[0]?.projectId,
      );
      setProjectsRead(failed ? "failed" : "read");
    });
    return () => {
      cancelled = true;
      projectRequestGuard.invalidate();
    };
  }, [placementTransport, projectRequestGuard]);

  useEffect(() => {
    // Without a computer for new threads the page still opens, as a Chat that
    // says why it cannot send; until the paired list is read, the Start waits.
    const ready = projectsRead !== "no" || (placementTransport === undefined && hostsLoaded);
    if (todoStart === undefined || !ready) return;
    const draft = mobileTodoStartDraft(todoStart, {
      hostId: placementTransport?.hostId ?? "",
      workProjects,
      codeProjects,
    });
    setPrompt(draft.prompt);
    setComposerMode(draft.mode);
    if (draft.mode === "work") setWorkProjectId(draft.projectId);
    if (draft.mode === "code") setCodeProjectId(draft.projectId);
    setTodoSource({
      todoId: String(todoStart.id),
      ...(draft.projectId === undefined ? {} : { projectId: draft.projectId }),
    });
    setPullRequestSource(undefined);
    setLinkedModelOptionId(undefined);
    setLinkedBranch(undefined);
    setPendingPromptHints(undefined);
    setComposerError(projectsRead === "failed" ? MOBILE_COPY.todoStartProjectsUnread : undefined);
    setCodeRetry(undefined);
    openPage();
    onTodoStartOpened?.();
  }, [
    codeProjects,
    hostsLoaded,
    onTodoStartOpened,
    openPage,
    placementTransport,
    projectsRead,
    todoStart,
    workProjects,
  ]);

  useEffect(() => {
    if (canStartScratchWork) {
      setWorkProjectId((current) =>
        current === undefined && workProjects.length === 0 ? NO_PROJECT_OPTION_ID : current,
      );
    } else {
      setWorkProjectId((current) =>
        current === NO_PROJECT_OPTION_ID ? workProjects[0]?.projectId : current,
      );
    }
  }, [canStartScratchWork, workProjects]);

  const selectedWorkProject = workProjects.find((project) => project.projectId === workProjectId);
  const usingScratchWork =
    composerMode === "work" && workProjectId === NO_PROJECT_OPTION_ID && canStartScratchWork;
  const selectedCodeProject = codeProjects.find((project) => project.projectId === codeProjectId);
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

  const createThread = async (mode: MobileCreateMode) => {
    if (creatingRef.current) return;
    // Capture the prompt, attachments, and draft-scoped overrides synchronously
    // before any await so no concurrent draft action can mutate an outgoing send.
    const outgoingPrompt = prompt;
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
    if (mode === "code" && outgoingAttachments.length > 0) {
      setComposerError(MOBILE_COPY.newThreadCodeNoFiles);
      return;
    }
    const attach =
      outgoingAttachments.length === 0
        ? undefined
        : (threadId: string) =>
            firstFiles.upload(placementTransport, threadId, outgoingAttachments);
    creatingRef.current = true;
    setCreating(true);
    setComposerError(undefined);
    try {
      if (mode === "code") {
        if (selectedCodeProject === undefined) {
          setComposerError(MOBILE_COPY.codeNoProject);
          return;
        }
        if (outgoingSelectedModel === undefined) {
          setComposerError("Choose a model from your computer before starting Code.");
          return;
        }
        const withLinkedBranch = (proposal: MobileCodeDeliveryTargetProposal) =>
          outgoingLinkedBranch === undefined
            ? proposal
            : { ...proposal, proposedBaseBranch: outgoingLinkedBranch };
        const row = await createMobileCodeFromPrompt({
          transport: placementTransport,
          prompt: outgoingPrompt,
          ...typedClaim,
          project: selectedCodeProject,
          providerInstanceId: outgoingSelectedModel.providerInstanceId,
          modelId: outgoingSelectedModel.modelId,
          ...(Object.keys(outgoingModelOptionValues).length === 0
            ? {}
            : { modelOptionValues: outgoingModelOptionValues }),
          ...(codeWorkspace === undefined ? {} : { workspace: codeWorkspace }),
          ...(codeOutcome === "from-message" ? {} : { outcomeKind: codeOutcome }),
          ...(selectedTerminalSession === undefined || selectedCodeProject.onServer === true
            ? {}
            : { terminalSession: selectedTerminalSession.request }),
          ...(startAsCoordinator && canStartScratchWork ? { coordinator: true } : {}),
          // What the page already shows is the person's confirmation; the
          // sheet is for one who asked to check the branch first.
          confirmDeliveryTarget: (proposal) => {
            const target = withLinkedBranch(proposal);
            return codeChecked ? requestDeliveryTarget(target) : confirmDeliveryAsShown(target);
          },
          onCreated: started,
          ...(codeRetry === undefined ? {} : { retry: codeRetry }),
        });
        if (promptRef.current === outgoingPrompt) setPrompt("");
        setLinkedModelOptionId(undefined);
        setLinkedModelOptionValues({});
        setLinkedBranch(undefined);
        setCodeRetry(undefined);
        setStartAsCoordinator(false);
        setSelectedTerminalSession(undefined);
        setPullRequestSource(undefined);
        void refresh();
        onOpenThread(row);
        return;
      }
      if (mode === "work") {
        if (outgoingSelectedModel === undefined) {
          setComposerError("Choose a model from your computer before starting Work.");
          return;
        }
        let targetWorkProject = selectedWorkProject;
        if (usingScratchWork) {
          const created = await createMobileScratchProject(placementTransport, {
            title: outgoingPrompt,
          });
          if (created.status === "refused") {
            setComposerError(created.message);
            return;
          }
          targetWorkProject = created.project;
        }
        if (targetWorkProject === undefined) {
          setComposerError(MOBILE_COPY.workNoProject);
          return;
        }
        const row = await createMobileWorkFromPrompt({
          transport: placementTransport,
          prompt: outgoingPrompt,
          ...typedClaim,
          projectId: targetWorkProject.projectId,
          providerInstanceId: outgoingSelectedModel.providerInstanceId,
          modelId: outgoingSelectedModel.modelId,
          ...(Object.keys(outgoingModelOptionValues).length === 0
            ? {}
            : { modelOptionValues: outgoingModelOptionValues }),
          bindingRevisionId: targetWorkProject.bindingRevisionId,
          ...(selectedTerminalSession === undefined ||
          usingScratchWork ||
          targetWorkProject.onServer === true
            ? {}
            : { terminalSession: selectedTerminalSession.request }),
          ...(startAsCoordinator && canStartScratchWork && !usingScratchWork
            ? { coordinator: true }
            : {}),
          onCreated: started,
          ...(attach === undefined ? {} : { attach }),
        });
        firstFiles.sent();
        if (promptRef.current === outgoingPrompt) setPrompt("");
        setLinkedModelOptionId(undefined);
        setLinkedModelOptionValues({});
        setLinkedBranch(undefined);
        setStartAsCoordinator(false);
        setSelectedTerminalSession(undefined);
        void refresh();
        onOpenThread(row);
        return;
      }
      const row = await createChat(
        outgoingPrompt,
        started,
        typedClaim.typedByPerson,
        attach,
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
      firstFiles.sent();
      if (promptRef.current === outgoingPrompt) setPrompt("");
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      void refresh();
      onOpenThread(row);
    } catch (cause) {
      if (cause instanceof MobileCodeCreationFailure) setCodeRetry(cause.retry);
      setComposerError(
        cause instanceof MobileInboxFailure
          ? cause.message
          : "Could not create a thread on the host.",
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const workChoices = [
    ...(canStartScratchWork
      ? [{ id: NO_PROJECT_OPTION_ID, label: MOBILE_COPY.workNoProjectOption }]
      : []),
    ...workProjects.map((project) => ({
      id: project.projectId,
      label: formatScreenshotSafeLabel(project.name),
    })),
  ];
  const projectChoices =
    composerMode === "code"
      ? codeProjects.map((project) => ({
          id: project.projectId,
          label: formatScreenshotSafeLabel(project.name),
        }))
      : composerMode === "work"
        ? workChoices
        : [];
  const chosenProject =
    composerMode === "code"
      ? selectedCodeProject
      : composerMode === "work"
        ? selectedWorkProject
        : undefined;
  const terminalSessionProjectId =
    canStartScratchWork &&
    !usingScratchWork &&
    chosenProject !== undefined &&
    chosenProject.onServer !== true &&
    (composerMode === "work" || composerMode === "code")
      ? chosenProject.projectId
      : undefined;
  const cloudWakeNotice =
    chosenProject?.cloudMachine?.state === "suspended" ||
    chosenProject?.cloudMachine?.state === "suspending"
      ? "This cloud computer is suspended and will wake when you start."
      : undefined;

  // Every way to the page says where its draft came from, so a source never
  // outlives the page that showed its label.
  const openNewThread = useCallback(() => {
    // Words still on the page keep the mode they were written in.
    if (promptNow.current.trim().length === 0) setComposerMode("chat");
    setStartAsCoordinator(false);
    setTodoSource(undefined);
    setPullRequestSource(undefined);
    setLinkedModelOptionId(undefined);
    setLinkedModelOptionValues({});
    setLinkedBranch(undefined);
    setComposerError(undefined);
    setDraftNotice(undefined);
    setPendingPromptHints(undefined);
    setCodeRetry(undefined);
    openPage();
  }, [openPage]);
  const startCodeThreadFromPullRequest = useCallback(
    (source: PullRequestCodeThreadSource) => {
      const forgeHost = source.host?.trim();
      const origin = forgeHost && forgeHost.length > 0 ? forgeHost : "github.com";
      const url =
        source.url ??
        `https://${origin}/${source.repositoryOwner}/${source.repositoryName}/pull/${source.number}`;
      const lines = [
        `Work on pull request #${source.number}: ${source.title}`,
        url,
        `Branch: ${source.headBranch} → ${source.baseBranch}`,
      ];
      setPlacementHostId(source.hostId);
      setComposerMode("code");
      setCodeProjectId(source.projectId);
      setTodoSource(undefined);
      setPullRequestSource({ number: source.number, projectId: source.projectId });
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setLinkedBranch(undefined);
      setPendingPromptHints(undefined);
      setPrompt(lines.join("\n"));
      setComposerError(undefined);
      setCodeRetry(undefined);
      openPage();
    },
    [openPage, setPlacementHostId],
  );
  const handledQuickActionKey = useRef(0);
  useEffect(() => {
    const key = props.quickActionNewChatKey ?? 0;
    if (key === 0 || key === handledQuickActionKey.current) return;
    handledQuickActionKey.current = key;
    openNewThread();
  }, [openNewThread, props.quickActionNewChatKey]);

  const creatingRef = useRef(creating);
  creatingRef.current = creating;
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const composerModeRef = useRef(composerMode);
  composerModeRef.current = composerMode;
  const workProjectIdRef = useRef(workProjectId);
  workProjectIdRef.current = workProjectId;
  const codeProjectIdRef = useRef(codeProjectId);
  codeProjectIdRef.current = codeProjectId;
  const todoSourceRef = useRef(todoSource);
  todoSourceRef.current = todoSource;
  const pullRequestSourceRef = useRef(pullRequestSource);
  pullRequestSourceRef.current = pullRequestSource;
  const linkedModelOptionIdRef = useRef(linkedModelOptionId);
  linkedModelOptionIdRef.current = linkedModelOptionId;
  const linkedModelOptionValuesRef = useRef(linkedModelOptionValues);
  linkedModelOptionValuesRef.current = linkedModelOptionValues;
  const linkedBranchRef = useRef(linkedBranch);
  linkedBranchRef.current = linkedBranch;
  const heldAttachmentsRef = useRef(firstFiles.held);
  heldAttachmentsRef.current = firstFiles.held;

  const captureCurrentDraft = useCallback((): RetainedNewThreadDraft | undefined => {
    const currentPrompt = promptRef.current;
    const currentAttachments = firstFiles.takeAll();
    if (currentPrompt.trim().length === 0 && currentAttachments.length === 0) return undefined;
    const mode = composerModeRef.current;
    const projectId =
      mode === "code"
        ? codeProjectIdRef.current
        : mode === "work"
          ? workProjectIdRef.current
          : undefined;
    return {
      id: globalThis.crypto.randomUUID(),
      mode,
      prompt: currentPrompt,
      ...(projectId === undefined ? {} : { projectId }),
      attachments: currentAttachments,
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
    };
  }, [firstFiles]);

  const applyPromptLink = useCallback(
    (link: MobilePromptLinkTarget, retainCurrent: boolean) => {
      if (creatingRef.current) return;
      if (retainCurrent) {
        const saved = captureCurrentDraft();
        if (saved !== undefined) {
          setRetainedDrafts((current) => [saved, ...current]);
        }
      } else {
        // Ensure no lingering attachments carry over into an incoming linked prompt.
        for (const file of firstFiles.takeAll()) {
          if (file.uri !== undefined) discardPickedCopy(file.uri);
        }
      }
      setComposerMode(link.mode);
      setStartAsCoordinator(false);
      setPrompt(link.prompt);
      setTodoSource(undefined);
      setPullRequestSource(undefined);
      setSelectedTerminalSession(undefined);
      setLinkedModelOptionId(undefined);
      setLinkedModelOptionValues({});
      setComposerError(undefined);
      setCodeRetry(undefined);
      const notices: string[] = [];
      if (link.removedHiddenChars > 0) {
        notices.push(
          `Removed ${String(link.removedHiddenChars)} hidden ${
            link.removedHiddenChars === 1 ? "character" : "characters"
          } from the linked prompt.`,
        );
      }
      if (link.mode === "code" && link.branch !== undefined) {
        if (isValidBranchName(link.branch)) {
          setLinkedBranch(link.branch);
        } else {
          setLinkedBranch(undefined);
          notices.push(
            "The link named a branch Octant can't use, so the draft starts from your usual branch.",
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
    [captureCurrentDraft, firstFiles],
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
      setComposerMode(target.mode);
      setStartAsCoordinator(false);
      if (target.mode === "code") setCodeProjectId(target.projectId);
      if (target.mode === "work") setWorkProjectId(target.projectId);
      setPrompt(target.prompt);
      firstFiles.replaceAll(target.attachments);
      setLinkedModelOptionId(target.linkedModelOptionId);
      setLinkedModelOptionValues(target.linkedModelOptionValues ?? {});
      setLinkedBranch(target.linkedBranch);
      setTodoSource(target.todoSource);
      setPullRequestSource(target.pullRequestSource);
      setSelectedTerminalSession(undefined);
      setComposerError(undefined);
      setDraftNotice(undefined);
      setCodeRetry(undefined);
    },
    [captureCurrentDraft, firstFiles],
  );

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
    const hasDraft = promptRef.current.trim().length > 0 || heldAttachmentsRef.current.length > 0;
    const sameText =
      composerModeRef.current === promptLinkStart.mode &&
      promptRef.current === promptLinkStart.prompt &&
      heldAttachmentsRef.current.length === 0;
    if (creatingRef.current || (hasDraft && !sameText)) {
      setPendingPromptLink(promptLinkStart);
    } else if (!sameText || hasHints) {
      applyPromptLink(promptLinkStart, false);
    }
    onPromptLinkOpened?.();
    openPage();
  }, [applyPromptLink, onPromptLinkOpened, openPage, promptLinkStart]);

  useEffect(() => {
    if (pendingPromptHints === undefined) return;
    let next: PendingPromptHints = pendingPromptHints;
    let changed = false;

    if (next.projectId !== undefined || next.repo !== undefined) {
      if (next.mode === "chat") {
        next = { ...next, projectId: undefined, repo: undefined };
        changed = true;
      } else if (projectsRead !== "no") {
        if (next.projectId !== undefined) {
          if (
            next.mode === "code" &&
            codeProjects.some((project) => project.projectId === next.projectId)
          ) {
            setCodeProjectId(next.projectId);
          } else if (
            next.mode === "work" &&
            workProjects.some((project) => project.projectId === next.projectId)
          ) {
            setWorkProjectId(next.projectId);
          }
        } else if (next.repo !== undefined && next.mode === "code") {
          const targetIdentity = normalizedRepositoryIdentity(next.repo);
          const matched =
            targetIdentity === undefined
              ? undefined
              : codeProjects.find(
                  (project) =>
                    project.connectedRepository !== undefined &&
                    normalizedRepositoryIdentity(
                      project.connectedRepository,
                      project.connectedRepositoryHost,
                    ) === targetIdentity,
                );
          if (matched !== undefined) {
            setCodeProjectId(matched.projectId);
          } else if (codeProjects.length > 0) {
            const missingRepo =
              "This computer has no Code Project connected to that repository, so check the selected Project before starting.";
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
        const unavailable =
          "The link asked for a model this computer doesn't offer here, so the draft uses your usual model.";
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
    codeProjects,
    models.loaded,
    models.loading,
    models.options,
    pendingPromptHints,
    projectsRead,
    workProjects,
  ]);
  const value = useMemo<NewThread>(
    () => ({
      openNewThread,
      startCodeThreadFromPullRequest,
      accessReason: placementAccessReason,
      staleReason:
        placementTransport === undefined || staleGate.allowProductMutations
          ? undefined
          : staleGate.message,
    }),
    [
      openNewThread,
      placementAccessReason,
      placementTransport,
      staleGate,
      startCodeThreadFromPullRequest,
    ],
  );

  const page: NewThreadPage = {
    inserts: composerInserts?.(placementTransport, standing, undefined, focus),
    typedScope: HOME_TYPED_SCOPE,
    mode: composerMode,
    prompt,
    creating,
    editable: composerEditable,
    draftNotice: draftNotice ?? cloudWakeNotice,
    error: composerError,
    modelLabel: effectiveModelLabel,
    modelDriverKind: effectiveSelectedModel?.driverKind,
    slashCommands: effectiveSelectedModel?.commands,
    slashProviderLabel: effectiveSelectedModel?.detail,
    placementLabel,
    placementDisabledReason,
    projectLabel: usingScratchWork ? MOBILE_COPY.workNoProjectOption : chosenProject?.name,
    projects: projectChoices,
    selectedProjectId: usingScratchWork ? NO_PROJECT_OPTION_ID : chosenProject?.projectId,
    hosts: hosts.map((host) => ({ id: host.hostId, label: host.label })),
    // The person's choice, also while that computer is out of reach, so the
    // menu stays to choose another.
    selectedHostId: placementHostId ?? placementTransport?.hostId,
    voice,
    sourceLabel:
      todoSource !== undefined
        ? MOBILE_COPY.todoSource
        : pullRequestSource !== undefined
          ? MOBILE_COPY.pullRequestSourceLabel(pullRequestSource.number)
          : undefined,
    onRemoveSource: () => {
      setTodoSource(undefined);
      setPullRequestSource(undefined);
    },
    onChangePrompt: (next) => {
      setPrompt(next);
      setCodeRetry(undefined);
    },
    attachments: {
      held: firstFiles.held,
      onRemove: firstFiles.remove,
      onPressAttach:
        composerMode === "code" ||
        attachmentOffer.sources.length === 0 ||
        placementTransport === undefined ||
        !staleGate.allowProductMutations
          ? undefined
          : () => setAttachOpen(true),
    },
    delivery:
      composerMode !== "code" || selectedCodeProject === undefined
        ? undefined
        : {
            workspace:
              selectedCodeProject.onServer === true
                ? "current-checkout"
                : (codeWorkspace ?? mobileCodeProjectWorkspace(selectedCodeProject)),
            allowsWorkspaceChoice: selectedCodeProject.onServer !== true,
            outcome: codeOutcome,
            checked: codeChecked,
            onSelectWorkspace: (workspace) => {
              setCodeWorkspace(workspace);
              setCodeRetry(undefined);
            },
            onSelectOutcome: (outcome) => {
              setCodeOutcome(outcome);
              setCodeRetry(undefined);
            },
            onSelectChecked: setCodeChecked,
          },
    ...(terminalSessionProjectId === undefined
      ? {}
      : {
          terminalSession: {
            selectedTitle: selectedTerminalSession?.title,
            onOpenPicker: () => setSessionPickerOpen(true),
            onClear: () => setSelectedTerminalSession(undefined),
          },
        }),
    ...(canStartScratchWork &&
    !usingScratchWork &&
    chosenProject !== undefined &&
    (composerMode === "code" || composerMode === "work")
      ? {
          coordinator: {
            enabled: startAsCoordinator,
            onToggle: setStartAsCoordinator,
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
      attachmentCount: entry.attachments.length,
      onRestore: () => restoreRetainedDraft(entry.id),
      onDiscard: () => discardRetainedDraft(entry.id),
    })),
    ...(composerMode === "code" && linkedBranch !== undefined
      ? {
          linkedBranch,
          onClearLinkedBranch: () => {
            if (creatingRef.current) return;
            setLinkedBranch(undefined);
            setCodeRetry(undefined);
          },
        }
      : {}),
    onPressModel: () => setModelOpen(true),
    onSelectMode: (mode) => {
      setPendingPromptHints(undefined);
      if (mode !== "code") setLinkedBranch(undefined);
      setComposerMode(mode);
      if (mode === "chat") setStartAsCoordinator(false);
      setComposerError(undefined);
      setCodeRetry(undefined);
      setSelectedTerminalSession(undefined);
    },
    onSelectHost: setPlacementHostId,
    onSelectProject: (projectId) => {
      setPendingPromptHints((current) =>
        current === undefined
          ? undefined
          : current.provider !== undefined || current.model !== undefined
            ? { ...current, projectId: undefined, repo: undefined }
            : undefined,
      );
      setLinkedBranch(undefined);
      if (composerMode === "code") {
        setCodeProjectId(projectId);
        // Another Project starts where it is used to.
        setCodeWorkspace(undefined);
      } else {
        setWorkProjectId(projectId);
        if (projectId === NO_PROJECT_OPTION_ID) setStartAsCoordinator(false);
      }
      setCodeRetry(undefined);
      setSelectedTerminalSession(undefined);
    },
    onRefreshHost: refreshPlacement,
    onSubmit: () => void createThread(composerMode),
    takesKeyboard,
  };

  return (
    <Context.Provider value={value}>
      <PageContext.Provider value={page}>{props.children}</PageContext.Provider>
      <AttachSourceSheet
        onClose={() => setAttachOpen(false)}
        onPasteImage={() => {
          setAttachOpen(false);
          void firstFiles.pasteImage();
        }}
        onSelect={(source) => {
          setAttachOpen(false);
          void firstFiles.pick(source);
        }}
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
          setCodeRetry(undefined);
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
      <CodeDeliveryTargetSheet
        onClose={() => finishDeliveryTarget(undefined)}
        onConfirm={finishDeliveryTarget}
        proposal={deliveryTargetProposal}
      />
      <TerminalSessionPickerSheet
        onClose={() => setSessionPickerOpen(false)}
        onSelect={(session: TerminalSessionSummary) =>
          setSelectedTerminalSession({
            request: {
              provider: session.provider,
              sessionId: session.sessionId,
              continuation: "text-handoff",
            },
            title: session.title,
          })
        }
        projectId={terminalSessionProjectId}
        selectedSessionId={
          selectedTerminalSession === undefined
            ? undefined
            : String(selectedTerminalSession.request.sessionId)
        }
        transport={placementTransport}
        visible={sessionPickerOpen}
      />
    </Context.Provider>
  );
}

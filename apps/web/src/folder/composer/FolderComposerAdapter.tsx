import { hasStorageOriginal, storageDraftRefusal } from "../../storage/storageDraft";
import { defaultDraftScope } from "../../composer/threadDraftScopes";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  composerTextWasTyped,
  noteTypedComposerText,
  sendingTyped,
  withTypedSend,
} from "@octant/client-runtime/typed-composer-text";
import { useArtifactCommandRequest } from "../../composer/artifactCommands";
import { useDismissibleMessage } from "../../composer/useDismissibleMessage";
import { useDroppedFolderMentions } from "../../composer/useDroppedFolderMentions";
import { MAX_FOLDER_ATTACHMENT_BYTES, MAX_FOLDER_TURN_ATTACHMENTS } from "@octant/contracts";
import {
  useNewTaskComposerStash,
  type ComposerStashSource,
  type ComposerStashTodoSource,
} from "../../composer/useNewTaskComposerStash";
import { attachAllowingFiles } from "../../composer/attachmentMediaType";
import { useDraftModelOptions } from "../../providers/useDraftModelOptions";
import {
  mentionChipsFromDraft,
  mentionChipsToDraft,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskAccessMode,
  useNewTaskPrompt,
  useNewTaskTypedScope,
  type NewTaskCreateFromSelection,
} from "../../composer/useNewTaskPrompt";
import type { DraftStartStay } from "../../composer/draftStartStay";
import { useDraftStayStarts } from "../../composer/useDraftStayStarts";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import { ComposerAttachButton } from "../../composer/ComposerAttachButton";
import type { ProjectId } from "@octant/contracts/projects";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { useExtensionDraftSelections } from "../../folderless/useExtensionDraftSelections";
import { useServerConnectorReach } from "../../folderless/useServerConnectorReach";
import {
  useComposerSlashCommands,
  ComposerSlashTypeahead,
  composerProviderCommands,
} from "../../composer/useComposerSlashCommands";
import {
  ComposerAtTypeahead,
  useComposerAtMenu,
  useThreadProviderMentions,
} from "../../composer/useComposerAtMenu";
import type { HostId, HostIdentity } from "@octant/contracts/host";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
} from "@octant/contracts/providers";
import {
  draftThreadModePresentation,
  type CreateHostViewScope,
  type ModelPickerSelection,
  type PickerGroup,
} from "@octant/domain";
import { TriangleAlert, X } from "../../ui/icons";
import { ProjectMark } from "../../projects/ProjectMark";
import { serverCodeProjectFor, useServerCodeProjects } from "../../projects/serverProjectEntries";
import { useCloudMachineProjectWake } from "../../projects/useCloudMachineProjectWake";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ComposerModelPicker,
  type ComposerAgentsChoice,
} from "../../providers/ComposerModelPicker";
import { providerFamilyForThread } from "../../providers/providerFamily";
import { HostSelector } from "../../shell/HostSelector";
import { OctantButton } from "../../ui/base/OctantButton";
import { clipboardHasImage } from "../../folderless/composerImagePaste";
import { ThreadComposer } from "../../composer/ThreadComposer";
import { WelcomeHeading } from "../../composer/WelcomeHeading";
import { ComposerVoiceButton } from "../../voice/ComposerVoiceButton";
import { selectedModelReadsImages, useFolderComposerImages } from "./useFolderComposerImages";
import { useSeesImages } from "../../harness/useSeesImages";
import { WorkImageAttachmentChips } from "./WorkImageAttachmentChips";
import { PermissionModePicker } from "../../checkout/PermissionModePicker";
import { GuardrailDefaultsContext } from "../../checkout/GuardrailLevelIndicator";
import { draftFolderMode } from "../draftFolderThreadAccess";
import { folderThreadAccessOfMode } from "../workPermissionModes";
import {
  ThreadMentionTypeahead,
  useThreadMentionTypeahead,
} from "../../folderless/ThreadMentionPicker";
import { useThreadMentions } from "../../folderless/useThreadMentions";
import { useComposerThreadDropRegistration } from "../../folderless/composerThreadDrop";
import { TrackerReferenceComposerHints } from "../../tracker/TrackerReferenceComposerHints";
import type { MentionableThreadId } from "@octant/contracts";
import { ComposerInput, type ComposerInputElement } from "../../composer/ComposerInput";
import { useComposerSendKeys } from "../../composer/composerSendKey";

export interface FolderDraftStartStay extends DraftStartStay {
  /** The Create from source captured when this start-and-stay was submitted. */
  readonly source?: NewTaskCreateFromSelection;
}

export interface FolderComposerAdapterProps {
  readonly stashSource?: ComposerStashSource;
  readonly stashTodo?: ComposerStashTodoSource;
  /** Text to start the composer with; a new revision replaces the draft once. */
  readonly promptRequest?: { readonly text: string; readonly revision: number };
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly projectRoot?: string;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedHostId?: HostId;
  readonly fixedHostId?: HostId;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly viewScope?: CreateHostViewScope;
  readonly onSelectHost?: (hostId: HostId) => void;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
  readonly selectedModelId?: ProviderModelId;
  readonly onSelectProvider: (selection: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => void;
  /** Opens Providers & Models from the start composer while none is ready. */
  readonly onOpenSettings?: () => void;
  readonly onCreateThread: (
    prompt: string,
    images?: ReadonlyArray<File>,
    threadMentionIds?: ReadonlyArray<MentionableThreadId>,
    computerUseSelection?: ExtensionSelection,
    extensionSelections?: ReadonlyArray<ExtensionSelection>,
    modelOptionValues?: ProviderModelOptionValues,
    stay?: FolderDraftStartStay,
    draftGeneration?: number,
  ) => boolean | void | Promise<boolean | void>;
  /**
   * `onCreateThread` honours a start that stays on the draft, so this composer
   * may offer ⌘↩ (start and stay).
   */
  readonly startsInBackground?: boolean;
  readonly extensionClient?: ExtensionClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** Allows submitting with no Project so the host makes a scratch folder for this thread. */
  readonly allowNoProject?: boolean;
  readonly onAttachFolder?: () => void;
  /** What stands at the column's foot, such as the way to the tour. */
  readonly foot?: ReactNode;
  /**
   * The Project picker, standing in the question in the Project's name's
   * place. Absent, the question names a Project the surface has fixed.
   */
  readonly projectQuestion?: ReactNode;
  readonly folderControl?: ReactNode;
  readonly createFromControl?: ReactNode;
  /** The new thread's choice of its agents' model, for the picker's Agents row. */
  readonly agentsChoice?: ComposerAgentsChoice | undefined;
  readonly onCancel: () => void;
  readonly creating?: boolean;
  readonly errorMessage?: string;
  readonly pendingMessage?: string;
  readonly onCancelFirstTurn?: () => void;
}

export function FolderComposerAdapter(props: FolderComposerAdapterProps) {
  const serverFolderProject = serverCodeProjectFor(
    useServerCodeProjects().folderProjects,
    props.projectId,
  );
  const cloudMachineWakeNotice = useCloudMachineProjectWake({ project: serverFolderProject });
  const [prompt, setPrompt] = useNewTaskPrompt();
  const primaryModel: ModelPickerSelection | undefined =
    props.selectedProviderInstanceId === undefined || props.selectedModelId === undefined
      ? undefined
      : { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId };
  const startsInBackground = props.startsInBackground === true;
  const [pickedMode, pickMode] = useNewTaskAccessMode();
  const mode = draftFolderMode({
    picked: pickedMode,
    defaults: useContext(GuardrailDefaultsContext),
    projectId: props.projectId,
    onServer: serverFolderProject !== undefined,
  });
  const typedScope = useNewTaskTypedScope();
  const artifactRequest = useArtifactCommandRequest(typedScope);
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = useContext(NewTaskDraftScopeContext);
  const storedMentionChips = mentionChipsFromDraft(
    draftScope === undefined || drafts === undefined ? [] : drafts.readMentionChips(draftScope),
  );
  const storedExtensionReceipts =
    draftScope === undefined || drafts === undefined
      ? []
      : drafts.readExtensionReceipts(draftScope);
  const {
    modelKey,
    modelOptionValues,
    setModelChoice: setOptionState,
  } = useDraftModelOptions(
    props.providerGroups ?? [],
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );

  const selectedFamily = providerFamilyForThread(
    props.providerGroups,
    props.selectedProviderInstanceId,
  );
  // A thread on a server is offered only connectors reached over an address.
  const serverReach = useServerConnectorReach(
    props.extensionClient,
    serverFolderProject !== undefined,
  );
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    ...(serverReach === undefined ? {} : { serverReach }),
    mode: THREAD_ROUTE.folder,
    projectId: props.projectId ?? null,
    ...(selectedFamily === undefined ? {} : { providerFamily: selectedFamily }),
    ...(storedExtensionReceipts.length === 0 ? {} : { initialReceipts: storedExtensionReceipts }),
  });
  const providerMentions = useThreadProviderMentions(props.providerGroups, {
    kind: "draft",
    mode: THREAD_ROUTE.folder,
    projectId: props.projectId,
    providerInstanceId: props.selectedProviderInstanceId,
  });
  const slash = useComposerSlashCommands({
    textarea: () => textareaRef.current,
    draft: prompt,
    onDraftChange: setPrompt,
    onResolveExtensionReference: extensionDraft.resolveReference,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
    providerMentions,
    serverReach,
  });
  const atMenu = useComposerAtMenu({
    agentScope:
      serverFolderProject !== undefined
        ? undefined
        : { mode: THREAD_ROUTE.folder, projectId: props.projectId },
    modelGroups: serverFolderProject !== undefined ? undefined : props.providerGroups,
    provider: providerMentions,
    textarea: () => textareaRef.current,
    draft: prompt,
    onDraftChange: setPrompt,
    onResolveExtensionReference: extensionDraft.resolveReference,
    serverReach,
  });
  const textareaRef = useRef<ComposerInputElement>(null);
  const appliedPromptRevision = useRef<number | undefined>(undefined);
  const promptRequest = props.promptRequest;
  useEffect(() => {
    if (promptRequest === undefined || appliedPromptRevision.current === promptRequest.revision) {
      return;
    }
    appliedPromptRevision.current = promptRequest.revision;
    setPrompt(promptRequest.text);
    textareaRef.current?.focus();
  }, [promptRequest]);
  const mentionListId = useId();
  const images = useFolderComposerImages();
  const threadMentions = useThreadMentions({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    draft: prompt,
    ...(props.projectId === undefined ? {} : { trackerProjectId: String(props.projectId) }),
    ...(storedMentionChips.length === 0 ? {} : { initialChips: storedMentionChips }),
  });
  const stayStarts = useDraftStayStarts({
    providerGroups: props.providerGroups,
    fallbackSelection: primaryModel,
    prompt,
    stashSource: props.stashSource,
    hasNextDraft: () =>
      images.staged.length > 0 ||
      images.whenScaled() !== undefined ||
      extensionDraft.stagedReceipts.length > 0 ||
      threadMentions.chips.length > 0,
  });
  const structuredDraftScope = useRef(draftScope);
  useLayoutEffect(() => {
    if (drafts === undefined || draftScope === undefined) return;
    if (structuredDraftScope.current === draftScope) return;
    structuredDraftScope.current = draftScope;
    threadMentions.restore(mentionChipsFromDraft(drafts.readMentionChips(draftScope)));
    extensionDraft.restore(drafts.readExtensionReceipts(draftScope));
  }, [drafts, draftScope, extensionDraft, threadMentions]);
  useEffect(() => {
    if (draftScope === undefined || drafts === undefined) return;
    if (structuredDraftScope.current !== draftScope) return;
    drafts.writeMentionChips(draftScope, mentionChipsToDraft(threadMentions.chips));
    drafts.writeExtensionReceipts(draftScope, extensionDraft.stagedReceipts);
  }, [drafts, draftScope, extensionDraft.stagedReceipts, threadMentions.chips]);
  const mention = useThreadMentionTypeahead({
    mentions: threadMentions.composer,
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    ...(props.creating === true ? { disabled: true } : {}),
  });
  const threadDropKey = useComposerThreadDropRegistration({
    enabled: threadMentions.composer !== undefined,
    onDraftChange: (next) => setPrompt(next),
    attachDroppedThread: threadMentions.attachDroppedThread,
  });
  const trimmed = prompt.trim();
  const sendKeys = useComposerSendKeys();
  const hasFolder = props.projectId !== undefined;
  const [projectRequired, setProjectRequired] = useState(false);
  // A model that cannot read images may still take one when Sees images can
  // describe it; the host decides again when the turn starts.
  const imageSupport = useSeesImages({
    readsImages: selectedModelReadsImages(props.providerGroups, {
      ...(props.selectedProviderInstanceId === undefined
        ? {}
        : { providerInstanceId: props.selectedProviderInstanceId }),
      ...(props.selectedModelId === undefined ? {} : { modelId: props.selectedModelId }),
    }),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    projectId: props.projectId === undefined ? undefined : String(props.projectId),
    providerInstanceId:
      props.selectedProviderInstanceId === undefined
        ? undefined
        : String(props.selectedProviderInstanceId),
    modelId: props.selectedModelId === undefined ? undefined : String(props.selectedModelId),
  }).takesImages;
  const [submitting, setSubmitting] = useState(false);
  const [scaledSubmit, setScaledSubmit] = useState<{
    readonly how: "open" | "stay";
    readonly scope: string | undefined;
    readonly projectId: ProjectId | undefined;
    readonly hostId: HostId | undefined;
  }>();
  // A send refused before the host saw it explains itself beside the composer,
  // since no thread exists to carry a reason.
  const canSubmit =
    !stayStarts.reserving &&
    trimmed.length > 0 &&
    !props.creating &&
    !submitting &&
    !atMenu.resolving &&
    !slash.resolving;
  const stash = useNewTaskComposerStash({
    mode: THREAD_ROUTE.folder,
    link: { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId },
    host: props.fixedHostId ?? props.selectedHostId,
    projectId: props.projectId,
    prompt: prompt,
    textarea: textareaRef,
    setPrompt,
    busy: props.creating === true || submitting || atMenu.resolving || slash.resolving,
    files: {
      current: images.staged.map((attachment) => attachment.file),
      change: images.replaceDraftFiles,
      attachmentLimit: MAX_FOLDER_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_FOLDER_ATTACHMENT_BYTES,
      readsImages: imageSupport !== false,
    },
    threads: { current: threadMentions.chips, change: threadMentions.restore },
    extensions: {
      current: extensionDraft.stagedReceipts,
      change: extensionDraft.restore,
      scopeKey: extensionDraft.scopeKey,
    },
    source: props.stashSource,
    todo: props.stashTodo,
  });

  useEffect(() => {
    if (props.projectId !== undefined) setProjectRequired(false);
  }, [props.projectId]);

  const failure = useDismissibleMessage(props.errorMessage);
  const renewFailure = failure.renew;
  const storageTarget = {
    groups: props.providerGroups,
    model: props.selectedModelId,
    provider: props.selectedProviderInstanceId,
    // A scratch Project has no identity to review until the first send.
    createsScratchProject: !hasFolder && props.allowNoProject === true,
    remote:
      serverFolderProject !== undefined ||
      (props.fixedHostId ?? props.selectedHostId ?? "local") !== "local",
    projectId: props.projectId,
  };
  const submit = useCallback(
    (how: "open" | "stay" = "open") => {
      if (!canSubmit) return;
      // `/deck` and its kin become a plain request: a first message has no
      // thread to open an artifact from yet.
      const sent = artifactRequest(trimmed);
      // A folder thread belongs to a Project. Unless the host supports making a
      // scratch folder for No Project, refuse here with a visible reason so the
      // Project control reads as a requirement rather than a suggestion.
      if (!hasFolder && props.allowNoProject !== true) {
        setProjectRequired(true);
        return;
      }
      // Resume from the next render so edits made while the picture was
      // scaling are paired with their own generation and the files that fit.
      const scaling = images.whenScaled();
      if (scaling !== undefined) {
        setSubmitting(true);
        void scaling.then(() => {
          setSubmitting(false);
          setScaledSubmit({
            how,
            scope: draftScope,
            projectId: props.projectId,
            hostId: props.fixedHostId ?? props.selectedHostId,
          });
        });
        return;
      }
      const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
        receipt.selection === undefined ? [] : [receipt.selection],
      );
      const staged = images.filesForSend();
      const storageIssue = storageDraftRefusal(staged, storageTarget);
      if (storageIssue) {
        images.refuse(storageIssue);
        return;
      }
      const stays = startsInBackground && !hasStorageOriginal(staged) && how === "stay";
      if (!stays) {
        const scope = draftScope ?? defaultDraftScope(THREAD_ROUTE.folder);
        const generation = drafts?.generation(scope);
        const unchanged = () => drafts?.generation(scope) === generation;
        setSubmitting(true);
        void threadMentions
          .resolveForSend()
          .then(async (threadMentionIds) => {
            const options: [
              (ExtensionSelection | undefined)?,
              (ReadonlyArray<ExtensionSelection> | undefined)?,
              (ProviderModelOptionValues | undefined)?,
              (FolderDraftStartStay | undefined)?,
              number?,
            ] = [];
            if (extensionSelections.length > 0 || Object.keys(modelOptionValues).length > 0)
              options[0] = undefined;
            if (extensionSelections.length > 0 || Object.keys(modelOptionValues).length > 0)
              options[1] = extensionSelections.length === 0 ? undefined : extensionSelections;
            if (Object.keys(modelOptionValues).length > 0) options[2] = modelOptionValues;
            if (generation !== undefined && !unchanged()) options[4] = generation;
            renewFailure();
            const created = await withTypedSend(props.onCreateThread, typedScope, sent)(
              sent,
              staged,
              threadMentionIds,
              ...options,
            );
            if (created !== false && unchanged()) {
              images.consume(staged);
              if (extensionSelections.length > 0) extensionDraft.clear();
            }
            return created;
          })
          .catch(() => undefined)
          .finally(() => {
            setSubmitting(false);
          });
        return;
      }
      const sentPrompt = sent;
      const typedByPerson = composerTextWasTyped(typedScope, sentPrompt);
      const sentReceipts = extensionDraft.stagedReceipts;
      const sentMentionChips = threadMentions.chips;
      const resolveMentions = threadMentions.resolveForSend;
      const sentSource = props.stashSource?.current;
      const sentModelOptions =
        Object.keys(modelOptionValues).length > 0 ? modelOptionValues : undefined;
      const sentSelection = primaryModel;
      stayStarts.enqueue(
        {
          mode: THREAD_ROUTE.folder,
          projectId: props.projectId,
          authorityHostId: props.fixedHostId ?? props.selectedHostId,
          prompt: sentPrompt,
          images: staged,
          typedByPerson,
          clear: () => {
            setPrompt("");
            images.clearAfterAccepted();
            extensionDraft.clear();
            threadMentions.clear();
            pickMode(undefined);
            if (sentSource !== undefined) props.stashSource?.change(undefined);
          },
        },
        async (capture) => {
          const threadMentionIds = await resolveMentions();
          const outcome = await capture((stay) =>
            sendingTyped(typedByPerson, sentPrompt, () =>
              props.onCreateThread(
                sentPrompt,
                staged,
                threadMentionIds,
                undefined,
                extensionSelections.length === 0 ? undefined : extensionSelections,
                sentModelOptions,
                {
                  ...stay,
                  ...(sentSource === undefined ? {} : { source: sentSource }),
                  ...(mode === undefined
                    ? {}
                    : { folderThreadAccess: folderThreadAccessOfMode(mode) }),
                },
              ),
            ),
          );
          return [{ selection: sentSelection, outcome }];
        },
        ({ mounted, nextDraftStarted, restoreSource }) => {
          if (!mounted || nextDraftStarted) return;
          if (typedByPerson) noteTypedComposerText(typedScope, sentPrompt);
          setPrompt((current) => (current === "" ? sentPrompt : current));
          pickMode(pickedMode);
          if (staged.length > 0) images.restore(staged);
          if (sentReceipts.length > 0) extensionDraft.restore(sentReceipts);
          if (sentMentionChips.length > 0) threadMentions.restore(sentMentionChips);
          if (sentSource !== undefined) restoreSource(sentSource);
        },
      );
    },
    [
      artifactRequest,
      canSubmit,
      draftScope,
      drafts,
      extensionDraft,
      hasFolder,
      images,
      mode,
      modelOptionValues,
      pickMode,
      pickedMode,
      primaryModel,
      props,
      renewFailure,
      setPrompt,
      startsInBackground,
      stayStarts,
      threadMentions,
      trimmed,
      typedScope,
    ],
  );

  useEffect(() => {
    if (!scaledSubmit) return;
    setScaledSubmit(undefined);
    if (
      scaledSubmit.scope === draftScope &&
      scaledSubmit.projectId === props.projectId &&
      scaledSubmit.hostId === (props.fixedHostId ?? props.selectedHostId)
    )
      submit(scaledSubmit.how);
  }, [draftScope, props.fixedHostId, props.projectId, props.selectedHostId, scaledSubmit, submit]);

  const folderDrops = useDroppedFolderMentions({
    scope:
      props.projectId === undefined
        ? undefined
        : { mode: THREAD_PROTOCOL.folderDraft, projectId: props.projectId },
    draft: prompt,
    onDraftChange: (text) => setPrompt(text),
    textarea: () => textareaRef.current,
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    hostId: props.fixedHostId ?? props.selectedHostId,
    refused: props.creating === true,
    onFiles: (files) =>
      void attachAllowingFiles(
        files,
        imageSupport,
        images.attach,
        images.refuse,
        "Choose an image-capable model to attach images.",
      ),
  });
  function attachFromTransfer(items: DataTransfer | null): boolean {
    if (items === null) return false;
    if (!clipboardHasImage(items)) return false;
    if (imageSupport === false) {
      images.refuse("This model cannot read images. Pick one that can.");
      return true;
    }
    return images.consumePaste(items);
  }

  function onDraftPaste(event: ClipboardEvent<ComposerInputElement>) {
    if (props.creating === true) return;
    if (attachFromTransfer(event.clipboardData)) event.preventDefault();
  }

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (mention.handleKeyDown(event)) return;
    const intent = sendKeys.intentOf(event, prompt);
    if (intent !== undefined) {
      event.preventDefault();
      // The other send (⌘↩, or ⌘⇧↩ while ⌘↩ sends) starts the thread and
      // leaves a fresh draft here.
      submit(startsInBackground && intent === "send-other" ? "stay" : "open");
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (props.creating && props.onCancelFirstTurn !== undefined) {
        props.onCancelFirstTurn();
      } else {
        props.onCancel();
      }
    }
  }

  const projectControl =
    props.folderControl !== undefined ? (
      props.folderControl
    ) : hasFolder && props.projectName !== undefined ? (
      <span className="composer-place" title={props.projectRoot}>
        <ProjectMark name={props.projectName} projectId={String(props.projectId)} />
        <span>{props.projectName}</span>
      </span>
    ) : (
      <span className="composer-place">
        <TriangleAlert aria-hidden="true" size={16} />
        <span>No folder</span>
        {props.onAttachFolder !== undefined ? (
          <OctantButton
            className="folder-composer-adapter__attach-btn"
            onClick={props.onAttachFolder}
            type="button"
            variant="link"
          >
            Attach folder
          </OctantButton>
        ) : null}
      </span>
    );
  const environmentControl = (
    <HostSelector
      presentation="environment"
      {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
      {...(props.selectedHostId === undefined ? {} : { selectedHostId: props.selectedHostId })}
      {...(props.fixedHostId === undefined ? {} : { fixedHostId: props.fixedHostId })}
      {...(props.lastSelectedHealthyHostId === undefined
        ? {}
        : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
      {...(props.viewScope === undefined ? {} : { viewScope: props.viewScope })}
      {...(props.onSelectHost === undefined ? {} : { onSelectHost: props.onSelectHost })}
      requiredCapability={THREAD_ROUTE.folder}
    />
  );

  return (
    <section aria-label="New thread" className="folder-composer-adapter">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading
            project={props.projectQuestion}
            projectName={props.projectId === undefined ? undefined : props.projectName}
          />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            notices={[
              ...(folderDrops.notice === undefined ? [] : [folderDrops.notice]),
              ...(images.message === undefined
                ? []
                : [
                    {
                      key: "image",
                      tone: "warning" as const,
                      text: images.message,
                      onDismiss: () => images.refuse(undefined),
                    },
                  ]),
              ...(stayStarts.notice === undefined ? [] : [stayStarts.notice]),
              ...(cloudMachineWakeNotice === undefined ? [] : [cloudMachineWakeNotice]),
              ...(failure.message !== undefined
                ? [
                    {
                      key: "error",
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: failure.message,
                      onDismiss: failure.dismiss,
                    },
                  ]
                : []),
              ...(projectRequired && !hasFolder
                ? [
                    {
                      key: "project-required",
                      holdsSend: true as const,
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: "Choose a Project before sending.",
                    },
                  ]
                : []),
              ...(props.creating
                ? [
                    {
                      key: "first-turn",
                      label: "First-turn status",
                      // Without Cancel it is passing by itself: the quiet
                      // line, still named for assistive technology.
                      ...(props.onCancelFirstTurn === undefined
                        ? { transient: true as const }
                        : {}),
                      tone: "neutral" as const,
                      role: "status" as const,
                      text: props.pendingMessage ?? "Starting the first turn…",
                      ...(props.onCancelFirstTurn === undefined
                        ? {}
                        : {
                            action: (
                              <OctantButton
                                onClick={props.onCancelFirstTurn}
                                size="sm"
                                type="button"
                                variant="secondary"
                              >
                                Cancel first turn
                              </OctantButton>
                            ),
                          }),
                    },
                  ]
                : []),
            ]}
            {...(threadDropKey === undefined ? {} : { threadDropKey })}
            startAccount={props.selectedProviderInstanceId}
            startContext={
              <>
                {projectControl}
                {environmentControl}
              </>
            }
            chips={
              <>
                {extensionDraft.receipts.length > 0 ? (
                  <ul aria-label="Selected extensions" className="composer-chips">
                    {extensionDraft.receipts.map((receipt) => (
                      <li className="chip" key={receipt.reference}>
                        <span>{receipt.label}</span>
                        {receipt.status.kind === "blocked" ? (
                          <span>{`Blocked: ${receipt.status.reason}`}</span>
                        ) : null}
                        <OctantButton
                          aria-label={`Remove ${receipt.label} extension`}
                          className="chip-x window-no-drag"
                          onClick={() => extensionDraft.remove(receipt.reference)}
                          type="button"
                          variant="bare"
                        >
                          <X aria-hidden="true" size={12} />
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <TrackerReferenceComposerHints draft={prompt} />
                <WorkImageAttachmentChips images={images} withMessage={false} />
              </>
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                {...(props.creating === true
                  ? {}
                  : { onPasteAsFile: (file: File) => images.attach([file]) })}
                inlineChips={mention.inlineChips}
                renderAgentChip={atMenu.renderAgentChip}
                aria-label="First message"
                aria-autocomplete="list"
                aria-expanded={atMenu.open || slash.open || mention.listed}
                aria-controls={
                  atMenu.open
                    ? atMenu.listId
                    : slash.open
                      ? slash.listId
                      : mention.listed
                        ? mentionListId
                        : undefined
                }
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active !== undefined
                      ? `${slash.listId}-${slash.active.id}`
                      : mention.activeOptionId === undefined
                        ? undefined
                        : `${mentionListId}-${mention.activeOptionId}`
                }
                autoFocus
                className="composer-input"
                disabled={props.creating}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  slash.sync(event.target.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.target.value, event.currentTarget.selectionStart);
                  mention.sync(event.target.value, event.currentTarget.selectionStart);
                }}
                onClick={(event) => {
                  mention.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                  slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                ref={textareaRef}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  if (folderDrops.onDrop(event) || attachFromTransfer(event.dataTransfer))
                    event.preventDefault();
                }}
                onKeyDown={handleKeyDown}
                onPaste={onDraftPaste}
                placeholder={draftThreadModePresentation(THREAD_ROUTE.folder).composerPlaceholder}
                value={prompt}
              />
            }
            typeahead={
              atMenu.open ? (
                <ComposerAtTypeahead controller={atMenu} />
              ) : slash.open ? (
                <ComposerSlashTypeahead controller={slash} />
              ) : mention.open ? (
                <ThreadMentionTypeahead
                  activeIndex={mention.activeIndex}
                  {...(threadMentions.composer?.busy === undefined
                    ? {}
                    : { busy: threadMentions.composer.busy })}
                  candidates={threadMentions.composer?.candidates ?? []}
                  listId={mentionListId}
                  onChoose={mention.choose}
                  onChooseTracker={mention.chooseTracker}
                  trackers={mention.trackers}
                  onHover={mention.setActiveIndex}
                />
              ) : null
            }
            row={{
              attach: (
                <ComposerAttachButton
                  storage={storageTarget}
                  busy={props.creating === true}
                  onRefused={images.refuse}
                  onFileSelected={(file) =>
                    attachAllowingFiles(
                      [file],
                      imageSupport,
                      images.attach,
                      images.refuse,
                      "This model cannot read images. Pick one that can.",
                    )
                  }
                />
              ),
              ...(props.createFromControl === undefined ? {} : { extras: props.createFromControl }),
              model: (
                <ComposerModelPicker
                  ariaLabel="Provider and model"
                  groups={props.providerGroups}
                  projectScope={{ mode: THREAD_ROUTE.folder, projectId: props.projectId }}
                  menuSide="bottom"
                  disabled={props.creating === true || submitting}
                  modelOptionValues={modelOptionValues}
                  onModelOptionChange={(optionId, value) => {
                    const values = { ...modelOptionValues };
                    if (value === undefined) delete values[optionId];
                    else values[optionId] = value;
                    setOptionState({ key: modelKey, values });
                  }}
                  onSelect={props.onSelectProvider}
                  agentsChoice={props.agentsChoice}
                  {...(props.onOpenSettings === undefined
                    ? {}
                    : { onOpenSettings: props.onOpenSettings })}
                  {...(props.selectedModelId === undefined
                    ? {}
                    : { selectedModelId: props.selectedModelId })}
                  {...(props.selectedProviderInstanceId === undefined
                    ? {}
                    : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
                />
              ),
              access:
                mode === undefined ? undefined : (
                  <PermissionModePicker
                    autoSupported={props.providerGroups.some(
                      (group) =>
                        group.instance.id === props.selectedProviderInstanceId &&
                        group.harnessAutoReview === "supported",
                    )}
                    disabled={props.creating === true || submitting}
                    onChange={pickMode}
                    value={mode}
                    warningScope={
                      props.projectId === undefined
                        ? "machine"
                        : { projectId: String(props.projectId) }
                    }
                  />
                ),
              dictate: (
                <ComposerVoiceButton
                  disabled={props.creating === true}
                  onTranscript={setPrompt}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send",
                send: {
                  ariaLabel:
                    props.errorMessage === undefined ? "Create thread" : "Retry creating thread",
                  disabled: !canSubmit,
                  onSend: () => submit(),
                },
              },
            }}
          />
        </div>

        {props.foot}
      </div>
    </section>
  );
}

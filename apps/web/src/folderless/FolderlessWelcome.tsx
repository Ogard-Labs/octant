import { hasStorageOriginal, storageDraftRefusal } from "../storage/storageDraft";
import { TEXT_WELCOME_KEY } from "../composer/threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  composerTextWasTyped,
  noteTypedComposerText,
  sendingTyped,
  withTypedSend,
} from "@octant/client-runtime/typed-composer-text";
import { useArtifactCommandRequest } from "../composer/artifactCommands";
import { useDraftModelOptions } from "../providers/useDraftModelOptions";
import {
  ComposerSlashTypeahead,
  useComposerSlashCommands,
  composerProviderCommands,
} from "../composer/useComposerSlashCommands";
import {
  ComposerAtTypeahead,
  composerProviderMentions,
  useComposerAtMenu,
} from "../composer/useComposerAtMenu";
import { useExtensionDraftSelections } from "./useExtensionDraftSelections";
import { providerFamilyForThread } from "../providers/providerFamily";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import { useNewTaskPrompt, useNewTaskTypedScope } from "../composer/useNewTaskPrompt";
import { pastedImageName } from "./composerImagePaste";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { FolderlessThreadControllerStatus } from "./useFolderlessThreadController";
import { HostSelector } from "../shell/HostSelector";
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
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import { useStagedFileAttachments } from "../composer/useStagedFileAttachments";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { useDraftAgentsChoice } from "../providers/agentsModelSettings";
import { ThreadComposer } from "../composer/ThreadComposer";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { NewThreadFoot } from "../shell/NewThreadFoot";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { useNewTaskComposerStash } from "../composer/useNewTaskComposerStash";
import { MAX_FOLDERLESS_TURN_ATTACHMENTS } from "@octant/contracts/folderless-threads";
import { MAX_COMPOSER_ATTACHMENT_BYTES } from "./composerAttachmentCapability";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../composer/attachmentImageFit";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { useDismissibleMessage } from "../composer/useDismissibleMessage";
import type { DraftStartStay } from "../composer/draftStartStay";
import { useDraftStayStarts } from "../composer/useDraftStayStarts";

export interface FolderlessWelcomeProps {
  readonly creating?: boolean;
  readonly errorMessage?: string;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedHostId?: HostId;
  readonly fixedHostId?: HostId;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly viewScope?: CreateHostViewScope;
  readonly onSelectHost?: (hostId: HostId) => void;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
  readonly selectedModelId?: ProviderModelId;
  /** Reads the effective skills and servers the `@` list offers. Absent: `@` lists none. */
  readonly extensionClient?: ExtensionClient;
  readonly onCreateFolderlessThread: (
    prompt: string,
    modelOptionValues?: ProviderModelOptionValues,
    extensionSelections?: ReadonlyArray<ExtensionSelection>,
    /**
     * Files staged before the chat exists. They upload to the new thread once it
     * is created and leave with the first message, as a folder draft's images do.
     */
    attachments?: ReadonlyArray<File>,
    stay?: DraftStartStay,
  ) => Promise<boolean | void> | boolean | void;
  /**
   * `onCreateFolderlessThread` honours a start that stays on the welcome screen, so this
   * composer may offer ⌘↩ (start and stay).
   */
  readonly startsInBackground?: boolean;
  readonly onSelectProvider?: (selection: ModelPickerSelection) => void;
  readonly onOpenSettings?: () => void;
  readonly onRetry?: () => void;
  readonly status?: FolderlessThreadControllerStatus;
}

export function FolderlessWelcome(props: FolderlessWelcomeProps) {
  const ready = props.status === undefined || props.status === "ready";
  // The thread about to start may choose its agents' model, as an open one does.
  const agentsChoice = useDraftAgentsChoice(TEXT_WELCOME_KEY);
  const [prompt, setPrompt] = useNewTaskPrompt();
  const typedScope = useNewTaskTypedScope();
  const artifactRequest = useArtifactCommandRequest(typedScope);
  const [attachmentNotice, setAttachmentNotice] = useState<string>();
  const [stagedFiles, setStagedFiles] = useState<ReadonlyArray<File>>([]);
  // The files as staged now, read by a picture whose scaling ends after the
  // last render, and the pictures still being scaled down.
  const stagedRef = useRef(stagedFiles);
  stagedRef.current = stagedFiles;
  const scaling = useRef(new Set<Promise<void>>());
  const [picturesScaling, setPicturesScaling] = useState(0);
  const pendingScalingSubmit = useRef<"open" | "stay" | undefined>(undefined);
  const latestSubmit = useRef<(how?: "open" | "stay") => void>(() => {});
  const primaryModel: ModelPickerSelection | undefined =
    props.selectedProviderInstanceId === undefined || props.selectedModelId === undefined
      ? undefined
      : { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId };
  const startsInBackground = props.startsInBackground === true;
  const stayStarts = useDraftStayStarts({
    providerGroups: props.providerGroups ?? [],
    fallbackSelection: primaryModel,
    prompt,
    hasNextDraft: () => stagedRef.current.length > 0,
  });
  // A file chosen here goes by the rules every composer applies to a message:
  // at most MAX_FOLDERLESS_TURN_ATTACHMENTS files, a large picture scaled down first,
  // and the files together within the message's total. This composer staged
  // every file as chosen, so the host refused the first message instead.
  const stageFile = (file: File) => {
    const name = pastedImageName(file);
    if (file.size === 0 || file.size > MAX_COMPOSER_ATTACHMENT_BYTES) {
      setAttachmentNotice(`${name} is ${file.size === 0 ? "empty" : "too large to attach"}.`);
      return;
    }
    if (stagedRef.current.length + scaling.current.size >= MAX_FOLDERLESS_TURN_ATTACHMENTS) {
      setAttachmentNotice(attachmentCountRefusal(MAX_FOLDERLESS_TURN_ATTACHMENTS));
      return;
    }
    setAttachmentNotice(undefined);
    const fitted = fitAttachmentImage(file).then((sent) => {
      scaling.current.delete(fitted);
      setPicturesScaling(scaling.current.size);
      const refusal = attachmentTotalRefusal(
        stagedRef.current.reduce((bytes, staged) => bytes + staged.size, 0),
        { name, size: sent.size },
      );
      if (refusal !== undefined) {
        setAttachmentNotice(refusal);
        return;
      }
      stagedRef.current = [...stagedRef.current, sent];
      setStagedFiles(stagedRef.current);
    });
    scaling.current.add(fitted);
    setPicturesScaling(scaling.current.size);
  };
  // This composer has no suggestion list, so a capability token typed here can
  // only ever leave as unattached prose; the refusal says where one attaches.
  const family = providerFamilyForThread(props.providerGroups, props.selectedProviderInstanceId);
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    mode: THREAD_ROUTE.text,
    projectId: null,
    ...(family === undefined ? {} : { providerFamily: family }),
  });
  const providerMentions = composerProviderMentions(
    props.providerGroups,
    props.selectedProviderInstanceId,
  );
  const slash = useComposerSlashCommands({
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
    providerMentions,
    ...(props.extensionClient === undefined
      ? {}
      : { onResolveExtensionReference: extensionDraft.resolveReference }),
  });
  const atMenu = useComposerAtMenu({
    agentScope: { mode: THREAD_ROUTE.text },
    modelGroups: props.providerGroups,
    provider: providerMentions,
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    ...(props.extensionClient === undefined
      ? {}
      : { onResolveExtensionReference: extensionDraft.resolveReference }),
  });
  const { modelKey, modelOptionValues, setModelChoice } = useDraftModelOptions(
    props.providerGroups ?? [],
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );
  const textareaRef = useRef<ComposerInputElement>(null);
  const stash = useNewTaskComposerStash({
    mode: THREAD_ROUTE.text,
    host: props.fixedHostId ?? props.selectedHostId,
    projectId: undefined,
    prompt,
    textarea: textareaRef,
    setPrompt,
    // A picture still being scaled down joins the staged files only when it
    // is done, so a draft stashed or restored meanwhile would leave it behind
    // or take it into the wrong draft.
    busy:
      !ready ||
      props.creating === true ||
      atMenu.resolving ||
      slash.resolving ||
      picturesScaling > 0,
    files: {
      current: stagedFiles,
      change: setStagedFiles,
      attachmentLimit: MAX_FOLDERLESS_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_COMPOSER_ATTACHMENT_BYTES,
      readsImages: true,
    },
    extensions: {
      current: extensionDraft.stagedReceipts,
      change: extensionDraft.restore,
      scopeKey: extensionDraft.scopeKey,
    },
  });
  const trimmed = prompt.trim();
  const sendKeys = useComposerSendKeys();
  const canSubmit =
    !stayStarts.reserving &&
    trimmed.length > 0 &&
    ready &&
    !props.creating &&
    !atMenu.resolving &&
    !slash.resolving;
  const failure = useDismissibleMessage(props.errorMessage);
  const statusMessage =
    failure.message ??
    (props.status === "loading"
      ? "Connecting…"
      : props.status === "conflict-reload"
        ? "Reloading…"
        : props.status === "disconnected"
          ? "Connection lost."
          : undefined);
  const settling =
    props.errorMessage === undefined &&
    (props.status === "loading" || props.status === "conflict-reload");

  const renewFailure = failure.renew;
  const storageTarget = {
    groups: props.providerGroups,
    model: props.selectedModelId,
    provider: props.selectedProviderInstanceId,
    remote: (props.fixedHostId ?? props.selectedHostId ?? "local") !== "local",
  };
  const submit = useCallback(
    (how: "open" | "stay" = "open") => {
      if (!canSubmit) return;
      // `/deck` and its kin become a plain request: a first message has no
      // thread to open an artifact from yet.
      const sent = artifactRequest(trimmed);
      // A picture still being scaled down is waited for, so it leaves with this
      // message rather than staying behind for the next one. One send waits:
      // each waiting one sent once scaling ended, so pressing Send twice
      // started two chats with the same first message. It sends the draft as
      // it stands then: sending the text as it was when Send was pressed lost
      // what was typed meanwhile, since starting the chat clears the draft.
      if (scaling.current.size > 0) {
        if (pendingScalingSubmit.current !== undefined) return;
        pendingScalingSubmit.current = how;
        void Promise.allSettled(scaling.current).then(() => {
          const pending = pendingScalingSubmit.current;
          pendingScalingSubmit.current = undefined;
          if (pending !== undefined) latestSubmit.current(pending);
        });
        return;
      }
      const sentFiles = stagedRef.current;
      const storageIssue = storageDraftRefusal(sentFiles, storageTarget);
      if (storageIssue) {
        setAttachmentNotice(storageIssue);
        return;
      }
      const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
        receipt.selection === undefined ? [] : [receipt.selection],
      );
      const options = Object.keys(modelOptionValues).length === 0 ? undefined : modelOptionValues;
      const submitted = sentFiles.length > 0 ? sentFiles : undefined;
      const stays = startsInBackground && !hasStorageOriginal(sentFiles) && how === "stay";
      if (!stays) {
        renewFailure();
        const onCreateFolderlessThread = withTypedSend(
          props.onCreateFolderlessThread,
          typedScope,
          sent,
        );
        const created =
          submitted !== undefined
            ? onCreateFolderlessThread(
                sent,
                options,
                extensionSelections.length > 0 ? extensionSelections : undefined,
                submitted,
              )
            : extensionSelections.length > 0
              ? onCreateFolderlessThread(sent, options, extensionSelections)
              : options === undefined
                ? onCreateFolderlessThread(sent)
                : onCreateFolderlessThread(sent, options);
        // Files and @ extension chips stay staged until the first message has left
        // with them: a refused create or failed upload otherwise loses them while
        // the prompt stays.
        const finalize = (outcome: boolean | void) => {
          if (outcome === false) return;
          if (submitted !== undefined) {
            setStagedFiles((current) => current.filter((file) => !submitted.includes(file)));
          }
          if (extensionSelections.length > 0) extensionDraft.clear();
        };
        if (created === undefined || typeof created === "boolean") {
          finalize(created);
        } else {
          void created.then(finalize).catch(() => undefined);
        }
        return;
      }
      const sentPrompt = sent;
      const typedByPerson = composerTextWasTyped(typedScope, sentPrompt);
      const sentReceipts = extensionDraft.stagedReceipts;
      const sentSelection = primaryModel;
      stayStarts.enqueue(
        {
          mode: THREAD_ROUTE.text,
          prompt: sentPrompt,
          images: submitted,
          typedByPerson,
          clear: () => {
            setPrompt("");
            setAttachmentNotice(undefined);
            if (sentFiles.length > 0) {
              stagedRef.current = stagedRef.current.filter((file) => !sentFiles.includes(file));
              setStagedFiles(stagedRef.current);
            }
            if (sentReceipts.length > 0) extensionDraft.clear();
          },
        },
        async (capture) => {
          const outcome = await capture((stay) =>
            sendingTyped(typedByPerson, sentPrompt, () =>
              props.onCreateFolderlessThread(
                sentPrompt,
                options,
                extensionSelections.length > 0 ? extensionSelections : undefined,
                submitted,
                stay,
              ),
            ),
          );
          return [{ selection: sentSelection, outcome }];
        },
        ({ mounted, nextDraftStarted }) => {
          if (!mounted || nextDraftStarted) return;
          if (typedByPerson) noteTypedComposerText(typedScope, sentPrompt);
          setPrompt((current) => (current === "" ? sentPrompt : current));
          if (sentFiles.length > 0) {
            stagedRef.current = sentFiles;
            setStagedFiles(sentFiles);
          }
          if (sentReceipts.length > 0) extensionDraft.restore(sentReceipts);
        },
      );
    },
    [
      artifactRequest,
      canSubmit,
      extensionDraft,
      modelOptionValues,
      primaryModel,
      props,
      renewFailure,
      setPrompt,
      startsInBackground,
      stayStarts,
      trimmed,
      typedScope,
    ],
  );
  latestSubmit.current = submit;

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    const intent = sendKeys.intentOf(event, prompt);
    if (intent !== undefined) {
      event.preventDefault();
      // The other send (⌘↩, or ⌘⇧↩ while ⌘↩ sends) starts the chat and
      // leaves a fresh draft here.
      submit(startsInBackground && intent === "send-other" ? "stay" : "open");
    }
  }

  return (
    <section aria-label="Thread welcome" className="draft-thread folderless-welcome">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            // Connecting and reloading settle by themselves: progress. A
            // disconnect, a refusal and an attachment refusal stay until
            // resolved: the pill.
            progress={settling ? { text: statusMessage ?? "" } : undefined}
            notices={[
              ...(stayStarts.notice === undefined ? [] : [stayStarts.notice]),
              ...(attachmentNotice === undefined
                ? []
                : [
                    {
                      key: "attachment",
                      tone: "warning" as const,
                      text: attachmentNotice,
                      onDismiss: () => setAttachmentNotice(undefined),
                    },
                  ]),
              ...(statusMessage === undefined || settling
                ? []
                : [
                    {
                      key: "status",
                      tone:
                        failure.message === undefined ? ("warning" as const) : ("danger" as const),
                      text: statusMessage,
                      // Without the connection nothing can be sent.
                      ...(ready ? {} : { holdsSend: true as const }),
                      ...(failure.message === undefined ? {} : { onDismiss: failure.dismiss }),
                      ...(!ready && props.status === "disconnected" && props.onRetry !== undefined
                        ? {
                            action: (
                              <OctantButton
                                onClick={props.onRetry}
                                size="sm"
                                type="button"
                                variant="secondary"
                              >
                                Reconnect
                              </OctantButton>
                            ),
                          }
                        : {}),
                    },
                  ]),
            ]}
            startAccount={props.selectedProviderInstanceId}
            startContext={
              <HostSelector
                presentation="environment"
                {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
                {...(props.selectedHostId === undefined
                  ? {}
                  : { selectedHostId: props.selectedHostId })}
                {...(props.fixedHostId === undefined ? {} : { fixedHostId: props.fixedHostId })}
                {...(props.lastSelectedHealthyHostId === undefined
                  ? {}
                  : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
                {...(props.viewScope === undefined ? {} : { viewScope: props.viewScope })}
                {...(props.onSelectHost === undefined ? {} : { onSelectHost: props.onSelectHost })}
                requiredCapability={THREAD_ROUTE.text}
              />
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                // No onPasteAsFile: a first Chat message needs words, since its
                // title is made from them, so a large paste stays text here.
                renderAgentChip={atMenu.renderAgentChip}
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active === undefined
                      ? undefined
                      : `${slash.listId}-${slash.active.id}`
                }
                aria-autocomplete={slash.offered ? "list" : undefined}
                aria-controls={atMenu.open ? atMenu.listId : slash.open ? slash.listId : undefined}
                aria-expanded={
                  !slash.offered && !atMenu.open ? undefined : atMenu.open || slash.open
                }
                aria-label="First message"
                autoFocus
                className="composer-input"
                disabled={!ready || props.creating}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  setAttachmentNotice(undefined);
                  slash.sync(event.target.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.target.value, event.currentTarget.selectionStart);
                }}
                onClick={(event) => {
                  slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onKeyDown={handleKeyDown}
                placeholder={draftThreadModePresentation(THREAD_ROUTE.text).composerPlaceholder}
                ref={textareaRef}
                value={prompt}
              />
            }
            chips={
              extensionDraft.receipts.length > 0 || stagedFiles.length > 0 ? (
                <>
                  <StagedFolderlessAttachments
                    files={stagedFiles}
                    onRemove={(removed) =>
                      setStagedFiles((current) => current.filter((staged) => staged !== removed))
                    }
                  />
                  {extensionDraft.receipts.length === 0 ? null : (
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
                  )}
                </>
              ) : undefined
            }
            typeahead={
              atMenu.open ? (
                <ComposerAtTypeahead controller={atMenu} />
              ) : slash.open ? (
                <ComposerSlashTypeahead controller={slash} />
              ) : undefined
            }
            row={{
              attach: (
                <ComposerAttachButton
                  storage={storageTarget}
                  busy={!ready || props.creating === true}
                  onRefused={setAttachmentNotice}
                  onFileSelected={stageFile}
                />
              ),
              model: (
                <ComposerModelPicker
                  ariaLabel="Provider and model"
                  disabled={!ready || props.creating === true}
                  groups={props.providerGroups ?? []}
                  menuSide="bottom"
                  modelOptionValues={modelOptionValues}
                  onModelOptionChange={(id, value) => {
                    const rest = Object.fromEntries(
                      Object.entries(modelOptionValues).filter(([key]) => key !== id),
                    );
                    setModelChoice({
                      key: modelKey,
                      values: value === undefined ? rest : { ...rest, [id]: value },
                    });
                  }}
                  onSelect={props.onSelectProvider ?? (() => undefined)}
                  agentsChoice={agentsChoice}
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
              dictate: (
                <ComposerVoiceButton
                  disabled={!ready || props.creating === true}
                  onTranscript={setPrompt}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send",
                send: { ariaLabel: "Create thread", disabled: !canSubmit, onSend: () => submit() },
              },
            }}
          />
        </div>
        <NewThreadFoot />
      </div>
    </section>
  );
}

/** The files a new Chat holds before its first send, each a chip that opens what it names. */
function StagedFolderlessAttachments(props: {
  readonly files: ReadonlyArray<File>;
  readonly onRemove: (file: File) => void;
}) {
  const { files, onRemove } = props;
  const staged = useMemo(
    () =>
      files.map((file, index) => ({
        id: `${file.name}-${index}`,
        name: pastedImageName(file),
        file,
      })),
    [files],
  );
  const entries = useStagedFileAttachments(staged);
  return (
    <AttachmentStrip
      attachments={entries}
      label="Attachments"
      onRemove={(id) => {
        const removed = staged.find((entry) => entry.id === id);
        if (removed !== undefined) onRemove(removed.file);
      }}
      placement="composer"
    />
  );
}

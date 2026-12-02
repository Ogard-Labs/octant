import { withTypedSend } from "@octant/client-runtime/typed-composer-text";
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
import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import type { ChatControllerStatus } from "./useChatController";
import { HostSelector } from "../shell/HostSelector";
import type { HostId, HostIdentity } from "@octant/contracts/host";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
} from "@octant/contracts/providers";
import {
  type CreateHostViewScope,
  type ModelPickerSelection,
  type PickerGroup,
} from "@octant/domain";
import { OctantButton } from "../ui/base/OctantButton";
import { ChatStarterIdeas } from "./ChatStarterIdeas";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { ComposerAttachmentIcon } from "../composer/ComposerAttachmentIcon";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ComposerStartTray } from "../composer/ComposerStartTray";
import { ThreadComposer } from "../composer/ThreadComposer";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { appendTranscript } from "../voice/appendTranscript";
import type { DraftRecentThread } from "../shell/DraftThreadWorkspace";
import { HomeStartList, type HomeStartModel } from "../shell/HomeStart";
import type { HomeListContributor, HomeListRead } from "../home/homeCards";
import { recentThreadRows } from "../home/useStartListRows";
import { WorkKindSwitch } from "../shell/WorkKindSwitch";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { useNewTaskComposerStash } from "../composer/useNewTaskComposerStash";
import { MAX_CHAT_TURN_ATTACHMENTS } from "@octant/contracts/chat";
import { MAX_COMPOSER_ATTACHMENT_BYTES } from "./composerAttachmentCapability";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../composer/attachmentImageFit";

export interface ChatWelcomeProps {
  /**
   * The threads this mode already has: the start list offers them to continue,
   * and the starter ideas appear only while there are none.
   */
  readonly recentThreads?: ReadonlyArray<DraftRecentThread>;
  /** The cards the start list draws under the composer; absent leaves only Continue. */
  readonly homeStart?: HomeStartModel;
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
  readonly onCreateChat: (
    prompt: string,
    modelOptionValues?: ProviderModelOptionValues,
    extensionSelections?: ReadonlyArray<ExtensionSelection>,
    /**
     * Files staged before the chat exists. They upload to the new thread once it
     * is created and leave with the first message, as a Work draft's images do.
     */
    attachments?: ReadonlyArray<File>,
  ) => Promise<boolean | void> | void;
  readonly onSelectProvider?: (selection: ModelPickerSelection) => void;
  readonly onOpenSettings?: () => void;
  readonly onRetry?: () => void;
  readonly status?: ChatControllerStatus;
}

export function ChatWelcome(props: ChatWelcomeProps) {
  const continueRows: ReadonlyArray<HomeListContributor> = [
    {
      id: "continue",
      useRows: (): HomeListRead => ({
        status: "ready",
        rows: recentThreadRows(props.recentThreads ?? []),
      }),
    },
  ];
  const ready = props.status === undefined || props.status === "ready";
  const [prompt, setPrompt] = useNewTaskPrompt();
  const typedScope = useNewTaskTypedScope();
  const [attachmentNotice, setAttachmentNotice] = useState<string>();
  const [stagedFiles, setStagedFiles] = useState<ReadonlyArray<File>>([]);
  // The files as staged now, read by a picture whose scaling ends after the
  // last render, and the pictures still being scaled down.
  const stagedRef = useRef(stagedFiles);
  stagedRef.current = stagedFiles;
  const scaling = useRef(new Set<Promise<void>>());
  const [picturesScaling, setPicturesScaling] = useState(0);
  const sendAwaitingScaling = useRef(false);
  const latestSubmit = useRef<() => void>(() => {});
  // A file chosen here goes by the rules every composer applies to a message:
  // at most MAX_CHAT_TURN_ATTACHMENTS files, a large picture scaled down first,
  // and the files together within the message's total. This composer staged
  // every file as chosen, so the host refused the first message instead.
  const stageFile = (file: File) => {
    const name = pastedImageName(file);
    if (file.size === 0 || file.size > MAX_COMPOSER_ATTACHMENT_BYTES) {
      setAttachmentNotice(`${name} is ${file.size === 0 ? "empty" : "too large to attach"}.`);
      return;
    }
    if (stagedRef.current.length + scaling.current.size >= MAX_CHAT_TURN_ATTACHMENTS) {
      setAttachmentNotice(attachmentCountRefusal(MAX_CHAT_TURN_ATTACHMENTS));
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
  const slash = useComposerSlashCommands({
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
  });
  const family = providerFamilyForThread(props.providerGroups, props.selectedProviderInstanceId);
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    mode: "chat",
    projectId: null,
    ...(family === undefined ? {} : { providerFamily: family }),
  });
  const atMenu = useComposerAtMenu({
    modelGroups: props.providerGroups,
    provider: composerProviderMentions(props.providerGroups, props.selectedProviderInstanceId),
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
    mode: "chat",
    host: props.fixedHostId ?? props.selectedHostId,
    projectId: undefined,
    prompt,
    textarea: textareaRef,
    setPrompt,
    // A picture still being scaled down joins the staged files only when it
    // is done, so a draft stashed or restored meanwhile would leave it behind
    // or take it into the wrong draft.
    busy: !ready || props.creating === true || atMenu.resolving || picturesScaling > 0,
    files: {
      current: stagedFiles,
      change: setStagedFiles,
      attachmentLimit: MAX_CHAT_TURN_ATTACHMENTS,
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
  const canSubmit = trimmed.length > 0 && ready && !props.creating && !atMenu.resolving;
  const statusMessage =
    props.errorMessage ??
    (props.status === "loading"
      ? "Connecting to Chat…"
      : props.status === "conflict-reload"
        ? "Reloading Chat…"
        : props.status === "disconnected"
          ? "Chat is disconnected."
          : undefined);
  const visibleStatusMessage = statusMessage ?? attachmentNotice;

  const submit = useCallback(() => {
    if (!canSubmit) return;
    // A picture still being scaled down is waited for, so it leaves with this
    // message rather than staying behind for the next one. One send waits:
    // each waiting one sent once scaling ended, so pressing Send twice
    // started two chats with the same first message. It sends the draft as
    // it stands then: sending the text as it was when Send was pressed lost
    // what was typed meanwhile, since starting the chat clears the draft.
    if (scaling.current.size > 0) {
      if (sendAwaitingScaling.current) return;
      sendAwaitingScaling.current = true;
      void Promise.allSettled(scaling.current).then(() => {
        sendAwaitingScaling.current = false;
        latestSubmit.current();
      });
      return;
    }
    const stagedFiles = stagedRef.current;
    const onCreateChat = withTypedSend(props.onCreateChat, typedScope, trimmed);
    const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
      receipt.selection === undefined ? [] : [receipt.selection],
    );
    const options = Object.keys(modelOptionValues).length === 0 ? undefined : modelOptionValues;
    const submitted = stagedFiles.length > 0 ? stagedFiles : undefined;
    const created =
      submitted !== undefined
        ? onCreateChat(
            trimmed,
            options,
            extensionSelections.length > 0 ? extensionSelections : undefined,
            submitted,
          )
        : extensionSelections.length > 0
          ? onCreateChat(trimmed, options, extensionSelections)
          : options === undefined
            ? onCreateChat(trimmed)
            : onCreateChat(trimmed, options);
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
    if (created === undefined) {
      finalize(true);
    } else {
      void created.then(finalize).catch(() => undefined);
    }
  }, [canSubmit, extensionDraft, props, trimmed, modelOptionValues, stagedFiles, typedScope]);
  latestSubmit.current = submit;

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <section aria-label="Chat welcome" className="draft-thread chat-welcome">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading hint={false} />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            // Connecting and reloading settle by themselves: progress. A
            // disconnect, a refusal and an attachment refusal stay until
            // resolved: cards.
            progress={
              props.errorMessage === undefined &&
              (props.status === "loading" || props.status === "conflict-reload")
                ? { text: statusMessage ?? "" }
                : undefined
            }
            notices={
              visibleStatusMessage === undefined ||
              (props.errorMessage === undefined &&
                (props.status === "loading" || props.status === "conflict-reload"))
                ? []
                : [
                    {
                      key: "status",
                      tone: props.errorMessage === undefined ? "warning" : "danger",
                      text: visibleStatusMessage,
                      ...(!ready && props.status === "disconnected" && props.onRetry !== undefined
                        ? {
                            action: (
                              <OctantButton
                                className="chat-welcome__retry"
                                onClick={props.onRetry}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                Retry Chat
                              </OctantButton>
                            ),
                          }
                        : {}),
                    },
                  ]
            }
            planUsage={{
              providerInstanceId:
                props.selectedProviderInstanceId === undefined
                  ? undefined
                  : String(props.selectedProviderInstanceId),
            }}
            startContext={
              <ComposerStartTray
                kind={<WorkKindSwitch />}
                environment={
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
                    {...(props.onSelectHost === undefined
                      ? {}
                      : { onSelectHost: props.onSelectHost })}
                    requiredCapability="chat"
                  />
                }
              />
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                // No onPasteAsFile: a first Chat message needs words, since its
                // title is made from them, so a large paste stays text here.
                renderModelChip={atMenu.renderModelChip}
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active === undefined
                      ? undefined
                      : `${slash.listId}-${slash.active.id}`
                }
                aria-autocomplete={slash.commandIds.length === 0 ? undefined : "list"}
                aria-controls={atMenu.open ? atMenu.listId : slash.open ? slash.listId : undefined}
                aria-expanded={
                  slash.commandIds.length === 0 && !atMenu.open
                    ? undefined
                    : atMenu.open || slash.open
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
                placeholder="Ask anything, or pick a Project to begin…"
                ref={textareaRef}
                value={prompt}
              />
            }
            chips={
              extensionDraft.receipts.length > 0 || stagedFiles.length > 0 ? (
                <>
                  {stagedFiles.length === 0 ? null : (
                    <ul aria-label="Attachments" className="composer-chips">
                      {stagedFiles.map((file, index) => {
                        const name = pastedImageName(file);
                        return (
                          <li className="chip min-w-0" key={`${file.name}-${index}`}>
                            <ComposerAttachmentIcon name={name} />
                            <span className="truncate">{name}</span>
                            <OctantButton
                              aria-label={`Remove ${name} attachment`}
                              className="chip-x shrink-0 window-no-drag"
                              onClick={() =>
                                setStagedFiles((current) =>
                                  current.filter((staged) => staged !== file),
                                )
                              }
                              type="button"
                              variant="bare"
                            >
                              ×
                            </OctantButton>
                          </li>
                        );
                      })}
                    </ul>
                  )}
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
                            ×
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
                  busy={!ready || props.creating === true}
                  onRefused={setAttachmentNotice}
                  onFileSelected={stageFile}
                />
              ),
              leading: <></>,
              trailing: (
                <>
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
                </>
              ),
              dictate: (
                <ComposerVoiceButton
                  disabled={!ready || props.creating === true}
                  onTranscript={(transcript) =>
                    setPrompt((current) => appendTranscript(typedScope, current, transcript))
                  }
                />
              ),
              actions: {
                kind: "send",
                send: { ariaLabel: "Start chat", disabled: !canSubmit, onSend: submit },
              },
            }}
          />
        </div>
        {(props.recentThreads?.length ?? 0) === 0 ? (
          <ChatStarterIdeas
            disabled={!ready || props.creating === true}
            onChoose={(idea) => {
              setPrompt(idea);
              textareaRef.current?.focus();
            }}
          />
        ) : null}
        <HomeStartList
          cacheScope={["chat", String(props.selectedHostId ?? "")].join("|")}
          extraRows={continueRows}
          homeStart={props.homeStart}
        />
      </div>
    </section>
  );
}

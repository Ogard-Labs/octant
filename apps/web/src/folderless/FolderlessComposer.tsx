import { TEXT_COMPOSER_SCOPE } from "../composer/threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { openNextWaitingThread } from "../shell/nextWaitingNavigation";
import type { SentPrompt } from "../composer/sentPrompts";
import { useComposerCompactionSend } from "../context/composerContextMeterScope";
import {
  ComposerAtTypeahead,
  useComposerAtMenu,
  useFolderlessProviderMentions,
} from "../composer/useComposerAtMenu";
import { archivedComposerInput } from "../composer/archivedThreadNotice";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { ComposerMark } from "../composer/ComposerMark";
import { useRegisterComposerMenuAction } from "../composer/ComposerMenuActions";
import { ComposerPanelMark } from "../composer/ComposerPanelMark";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import { useStagedFileAttachments } from "../composer/useStagedFileAttachments";
import type { ComposerStashBinding } from "../composer/useComposerStash";
import {
  useId,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Globe, SlidersHorizontal, X } from "../ui/icons";
import type { FolderlessAttachmentId } from "@octant/contracts/folderless-threads";
import { clipboardHasImage, collectPastedImages } from "./composerImagePaste";
import {
  ThreadMentionTypeahead,
  useThreadMentionTypeahead,
  type ThreadMentionChip,
  type ThreadMentions,
} from "./ThreadMentionPicker";
import { TrackerReferenceComposerHints } from "../tracker/TrackerReferenceComposerHints";
import type {
  CanvasContextSelection,
  CanvasContextSelectionId,
} from "@octant/contracts/canvasContext";
import type {
  PreviewContextSelection,
  PreviewContextSelectionId,
} from "@octant/contracts/previews";
import type { ComposerExtensionSelection } from "../composer/composerExtensionSelection";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { ImageGenerationProfileView, ImageGenerationScopeId } from "@octant/contracts";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import { ImageGenerationAction } from "../image/ImageGenerationAction";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { applyComposerCaret } from "../composer/composerThreadDraftStore";
import { markInteraction, markInteractionAfterPaint } from "../polling/interactionTrace";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ThreadComposer, type ComposerPendingHandoff } from "../composer/ThreadComposer";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import type { ComposerNoticeItem, ComposerProgress } from "../composer/ComposerNotice";
import { useDismissibleMessage } from "../composer/useDismissibleMessage";
import {
  ComposerModelPicker,
  isComposerReasoningOption,
  type ComposerAgentsChoice,
} from "../providers/ComposerModelPicker";
import { useComposerSuggestionInput } from "../composer/useComposerSuggestionInput";
import {
  ComposerSlashTypeahead,
  composerProviderCommands,
  useComposerSlashCommands,
} from "../composer/useComposerSlashCommands";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { useComposerSendKeys } from "../composer/composerSendKey";

export type FolderlessComposerResearchRouting = "automatic" | "searxng" | "provider-native";

export interface FolderlessComposerOption {
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly id: string;
  readonly label: string;
}

export interface FolderlessComposerSelection {
  readonly options: ReadonlyArray<FolderlessComposerOption>;
  readonly value: string;
}

export type FolderlessComposerAttachmentCapability =
  | { readonly kind: "supported" }
  | { readonly kind: "unavailable"; readonly reason: string };

export type FolderlessComposerResearchBackend =
  | { readonly kind: "disabled" }
  | { readonly kind: "selected"; readonly backend: "searxng" | "provider-native" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface FolderlessComposerResearch {
  readonly backend: FolderlessComposerResearchBackend;
  readonly enabled: boolean;
  readonly routing: FolderlessComposerResearchRouting;
}

/**
 * One selectable option the selected model declares (effort, reasoning, speed
 * tier). `value` is the thread's current choice; absent means provider default.
 */
export interface FolderlessComposerModelOption {
  readonly id: string;
  readonly displayName: string;
  readonly values: ReadonlyArray<string>;
  readonly value?: string;
}

/**
 * Sentinel select id for "use the provider default". Provider option values
 * are trimmed tokens (`low`, `fast`), so a value with spaces never collides.
 */
const MODEL_OPTION_DEFAULT_ID = "(provider default)";

export type FolderlessFileSelectionResult =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly reason: string };

export interface FolderlessComposerProps {
  /** What the empty box says before the thread's first message, in place of "Reply…". */
  readonly messagePlaceholder?: string;
  /** The draft this composer holds (see `threadDraftScope`). */
  readonly typedScope?: string | undefined;
  /** This thread's sent prompts, newest first, for ArrowUp recall. */
  readonly recall?: ReadonlyArray<SentPrompt> | undefined;
  readonly stash?: ComposerStashBinding | undefined;
  readonly readOnly?: boolean;
  /** A side conversation has no agent tools. */
  readonly storage?: import("../storage/StoragePicker").StorageTarget | undefined;
  readonly agentThreadId?: string | null;
  /** Caller-owned pending text. The component never persists or clears this value itself. */
  readonly draft: string;
  /** Restored caret for this thread. Applied when `caretRestoreKey` changes. */
  readonly caretIndex?: number;
  /** Identity of the thread whose caret should be restored, typically its id. */
  readonly caretRestoreKey?: string;
  readonly onCaretIndexChange?: (caretIndex: number) => void;
  readonly isSending: boolean;
  readonly model: FolderlessComposerSelection;
  readonly onDraftChange: (draft: string, caretIndex?: number) => void;
  /** Receives the browser-selected File only; file paths are not accepted or exposed. */
  /**
   * Takes a chosen, dropped or pasted file and reports whether Chat accepted
   * it or refused it with a reason.
   */
  readonly onFileSelected: (
    file: File,
  ) => FolderlessFileSelectionResult | Promise<FolderlessFileSelectionResult>;
  readonly onModelChange: (modelId: string) => void;
  readonly onProviderChange: (providerId: string) => void;
  readonly onResearchChange: (research: {
    readonly enabled: boolean;
    readonly routing: FolderlessComposerResearchRouting;
  }) => void;
  /** Returns true only when the caller's authoritative send operation succeeded. */
  /**
   * `opposite` is true when the other send key sent it: while a reply runs,
   * that does the opposite of the While a turn runs setting for this message.
   */
  readonly onSend: (draft: string, opposite?: boolean) => Promise<boolean> | boolean;
  /**
   * What a message sent now does by default on this client, given only while
   * a turn runs: streaming, or waiting on the person's answer. It names the
   * send button and the composer's status; absent, both keep the plain
   * send or queue wording.
   */
  readonly whileTurnRuns?: "steer" | "queue";
  /** A queue chord the composer's key handler hands to the thread's queue; true when it acted. */
  readonly onQueueKey?: (event: KeyboardEvent<ComposerInputElement>) => boolean;
  readonly onStop?: () => void;
  /** Set once a Stop did not end the response and the provider can kill it alone. */
  readonly onForceStop?: () => void;
  /**
   * True while a message the user already sent is waiting for the response in
   * flight to finish. The composer only says so; it never asks the user to
   * manage that message.
   */
  readonly queue?: ReactNode;
  /** The boundary the next message will cross, drawn at the head of the frame. */
  readonly pendingHandoff?: ComposerPendingHandoff;
  /** The thread's info panel, and its button in the box's row. */
  readonly info?: ReactNode;
  readonly queueing?: boolean;
  readonly threadBusy?: boolean;
  readonly provider: FolderlessComposerSelection;
  readonly research: FolderlessComposerResearch;
  /**
   * When picker groups are provided (with `onSelectModel`), the composer
   * renders the shared searchable provider/model picker instead of the
   * fallback OctantSelectField rows.
   */
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
  readonly selectedModelId?: ProviderModelId;
  readonly onSelectModel?: (selection: ModelPickerSelection) => void | Promise<void>;
  /** Lets the model picker's "no provider ready" state open Settings. */
  readonly onOpenSettings?: () => void;
  readonly attachment?: FolderlessComposerAttachmentCapability;
  /**
   * Image-specific capability. Pasting an image is offered only while
   * this is `supported`; an unavailable provider/model keeps the clipboard
   * bytes unread and surfaces the host's reason instead.
   */
  readonly imageAttachment?: FolderlessComposerAttachmentCapability;
  /** Called with a user-facing reason when a pasted image was not attached. */
  readonly onImagePasteRejected?: (reason: string) => void;
  readonly attachmentBusy?: boolean;
  readonly pendingAttachments?: ReadonlyArray<{
    readonly id: FolderlessAttachmentId;
    readonly displayName: string;
    /** The file as the person attached it, which its chip opens. */
    readonly file?: File;
  }>;
  readonly attachmentRemovalDisabled?: boolean;
  readonly onRemoveAttachment?: (attachmentId: FolderlessAttachmentId) => void;
  /**
   * Explicit, source-versioned preview selections attached as agent context.
   * Each is separately removable before send; the host reauthorizes the
   * opaque target and rechecks the source version at send time.
   */
  readonly pendingPreviewSelections?: ReadonlyArray<PreviewContextSelection>;
  readonly onRemovePreviewSelection?: (selectionId: PreviewContextSelectionId) => void;
  readonly pendingCanvasSelections?: ReadonlyArray<CanvasContextSelection>;
  readonly onRemoveCanvasSelection?: (selectionId: CanvasContextSelectionId) => void;
  readonly pendingExtensionSelections?: ReadonlyArray<FolderlessComposerExtensionSelection>;
  readonly onRemoveExtensionSelection?: (reference: string) => void;
  readonly threadMentions?: FolderlessComposerThreadMentions;
  /**
   * The thread the window is showing, which Navigator's next message carries
   * unless the person removes it. Only Navigator's composer is given one.
   * `leftOut` names why the next message will not carry it after all.
   */
  readonly pageThread?: {
    readonly title: string;
    readonly leftOut?: string;
    readonly onRemove: () => void;
  };
  /** Registered composer drop zone. Absent when mentions are unreachable. */
  readonly threadDropKey?: string;
  /** Compact opt-in multi-model pool control, rendered by the caller. */
  readonly poolControl?: ReactNode;
  /** A model pool is on, which the row marks as a changed model option. */
  readonly poolActive?: boolean;
  /** Model options declared by the selected model, rendered beside the picker. */
  readonly modelOptions?: ReadonlyArray<FolderlessComposerModelOption>;
  /** `undefined` clears the option back to the provider default. */
  readonly onModelOptionChange?: (optionId: string, value: string | undefined) => void;
  /** The thread's choice of the model its agents run on, for the picker's Agents row. */
  readonly agentsChoice?: ComposerAgentsChoice | undefined;
  readonly onResolveExtensionReference?: (draft: string) => Promise<boolean>;
  readonly sendDisabledReason?: string;
  /** A move review uses no model on this computer. */
  readonly providerDisabledReason?: string;
  /**
   * The reason stands until the person acts on it, so the pill says it. One
   * that passes by itself (an upload) is only the prompt's description.
   */
  readonly sendDisabledStands?: boolean;
  /** The thread is archived, so its message box takes nothing until Restore. */
  readonly archived?: boolean;
  /** What the thread has to say in the composer's pill, before sending's own. */
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  readonly stopDisabledReason?: string;
  /**
   * A Stop was pressed on the running response and the host has not yet said
   * how it ended, so the response keeps running until the runtime confirms.
   */
  readonly stopping?: boolean;
  /** The Create image action. Absent when the host serves no image generation. */
  readonly imageGeneration?: {
    readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
    readonly client: ImageGenerationClient;
    readonly scopeId: ImageGenerationScopeId;
    readonly onOpenSettings?: () => void;
  };
}

/**
 * The `#thread` mention surface is shared with the checkout composer, so its chip
 * and wiring shapes live beside the picker itself. These aliases keep the
 * composer's published prop names stable for existing callers.
 */
export type FolderlessComposerThreadMentionChip = ThreadMentionChip;
export type FolderlessComposerThreadMentions = ThreadMentions;

export type FolderlessComposerExtensionSelection = ComposerExtensionSelection;

export function FolderlessComposer(props: FolderlessComposerProps) {
  const messageRef = useRef<ComposerInputElement>(null);
  const [extensionResolving, setExtensionResolving] = useState(false);
  const resolveExtensionReference = useCallback(
    async (reference: string): Promise<boolean> => {
      const resolver = props.onResolveExtensionReference;
      if (resolver === undefined) return false;
      setExtensionResolving(true);
      try {
        return await resolver(reference);
      } finally {
        setExtensionResolving(false);
      }
    },
    [props.onResolveExtensionReference],
  );

  const statusId = useId();
  const providerId = useId();
  const modelId = useId();
  const mentionListId = useId();
  const attachment = props.attachment ?? { kind: "supported" as const };
  const imageAttachment = props.imageAttachment ?? attachment;
  const mentionCandidates = props.threadMentions?.candidates ?? [];
  const mention = useThreadMentionTypeahead({
    mentions: props.threadMentions,
    draft: props.draft,
    onDraftChange: props.onDraftChange,
    textarea: () => messageRef.current,
    disabled: false,
  });
  const activeMention = mention.activeOptionId;
  const providerMentions = useFolderlessProviderMentions(
    props.providerGroups,
    props.selectedProviderInstanceId,
    props.agentThreadId,
  );
  const slash = useComposerSlashCommands({
    draft: props.draft,
    onDraftChange: (draft, caretIndex) => {
      props.onDraftChange(draft, caretIndex);
      rememberCaret(caretIndex ?? null);
    },
    textarea: () => messageRef.current,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
    providerMentions,
    ...(props.onResolveExtensionReference === undefined
      ? {}
      : { onResolveExtensionReference: resolveExtensionReference }),
  });
  const atMenu = useComposerAtMenu({
    agentScope:
      props.agentThreadId === null
        ? undefined
        : { mode: THREAD_ROUTE.text, threadId: props.agentThreadId },
    modelGroups: props.agentThreadId === null ? undefined : props.providerGroups,
    provider: providerMentions,
    draft: props.draft,
    onDraftChange: props.onDraftChange,
    textarea: () => messageRef.current,
    ...(props.onResolveExtensionReference === undefined
      ? {}
      : { onResolveExtensionReference: resolveExtensionReference }),
  });
  const trimmedDraft = props.draft.trim();
  const sendKeys = useComposerSendKeys();
  const blocked =
    props.sendDisabledReason ??
    (atMenu.askingToMove && !props.readOnly ? undefined : props.providerDisabledReason);
  const baseSendDisabledReason =
    blocked ?? (trimmedDraft.length === 0 ? "Enter a message before sending." : undefined);
  const [sendPending, setSendPending] = useState(false);
  // A compaction the person asked for holds Send; one a rule started queues it.
  const sendHeld = useComposerCompactionSend() === "holds";
  const [attachmentNotice, setAttachmentNotice] = useState<string>();
  const [sendError, setSendError] = useState<string | undefined>(undefined);
  const sendDisabledReason = extensionResolving
    ? "Resolving selected extension…"
    : sendPending
      ? "Sending message…"
      : baseSendDisabledReason;
  const stopDisabledReason =
    props.stopDisabledReason ??
    (props.isSending && props.stopping === true
      ? "Stopping this response…"
      : props.isSending && props.onStop === undefined
        ? "Stopping is unavailable for this response."
        : undefined);
  // Settings belong to the running turn; the draft, attachments, and mentions
  // belong to the next message and stay editable so it can be sent right away.
  const settingsLocked = props.isSending;
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false);
  const declaredModelOptions = props.modelOptions ?? [];
  // The compact picker owns all model settings. The fallback composer keeps
  // its separate option controls, and this surface still owns pool controls.
  const optionsSurfaceModelOptions =
    props.providerGroups !== undefined && props.onSelectModel !== undefined
      ? []
      : declaredModelOptions.filter((option) => !isComposerReasoningOption(option));
  const hasModelOptionControls =
    optionsSurfaceModelOptions.length > 0 || props.poolControl !== undefined;
  // "Set" mirrors the select's own fallback: a stored value the model no
  // longer declares renders as the provider default, so it must not light the
  // trigger either.
  const anyModelOptionSet = optionsSurfaceModelOptions.some(
    (option) => option.value !== undefined && option.values.includes(option.value),
  );
  const mentionNotice = useDismissibleMessage(props.threadMentions?.statusMessage);
  const status = composeStatus({
    attachment,
    imageAttachment,
    research: props.research.backend,
    sendDisabledReason,
    sendHeldReason: props.sendDisabledStands === true ? blocked : undefined,
    sendError,
    sendPending,
    ...(attachment.kind === "unavailable" && attachment.reason === attachmentNotice
      ? { attachmentRefusal: attachmentNotice }
      : {}),
    onDismissAttachmentRefusal: () => setAttachmentNotice(undefined),
    onDismissSendError: () => setSendError(undefined),
    stopDisabledReason,
    isSending: props.isSending,
    ...(props.whileTurnRuns === undefined ? {} : { whileTurnRuns: props.whileTurnRuns }),
    mentionNotice,
  });
  // The full status text stays the prompt's description for assistive
  // technology and is never drawn; only actionable state (errors, refusals) is
  // the pill at the box, and announces itself there.

  // `.composer-input` sizes itself through `field-sizing: content` with the
  // system's 60–240px bounds; an inline height would override the stylesheet
  // and reintroduce the legacy clamp. The measurement runs only for engines
  // without field-sizing (remote clients in Safari/Firefox), mirroring the
  // same bounds so both paths render the same composer.
  useLayoutEffect(() => {
    const message = messageRef.current;
    if (message === null) return;
    if (typeof CSS?.supports === "function" && CSS.supports("field-sizing", "content")) return;
    message.style.height = "0px";
    message.style.height = `${Math.min(Math.max(message.scrollHeight, 60), 240)}px`;
  }, [props.draft]);

  useLayoutEffect(() => {
    if (props.caretRestoreKey === undefined || props.caretIndex === undefined) return;
    applyComposerCaret(messageRef.current, props.caretIndex, props.draft.length);
  }, [props.caretRestoreKey]);

  const suggestionInput = useComposerSuggestionInput(props.draft, (text) =>
    props.onDraftChange(text, text.length),
  );

  function rememberCaret(caretIndex: number | null) {
    if (caretIndex === null) return;
    props.onCaretIndexChange?.(caretIndex);
  }

  function send(opposite = false, goNext = false) {
    if (props.readOnly || sendDisabledReason !== undefined || sendHeld) return;
    if (atMenu.reviewMove()) {
      setSendError(undefined);
      return;
    }
    markInteraction("renderer", "send-requested");
    setSendPending(true);
    setSendError(undefined);
    void (async () => {
      try {
        const sent = opposite
          ? await props.onSend(props.draft, true)
          : await props.onSend(props.draft);
        if (!sent) {
          setSendError("Message could not be sent. Your draft is still here; try again.");
        } else {
          markInteraction("renderer", "send-acknowledged");
          markInteractionAfterPaint("send");
          // Only once the host has accepted the message: a refusal keeps the
          // person here with the draft and the sentence above.
          if (goNext) openNextWaitingThread();
        }
      } catch {
        setSendError("Message could not be sent. Your draft is still here; try again.");
      } finally {
        setSendPending(false);
      }
    })();
  }

  function syncTokens(draft: string, caretIndex: number | null) {
    atMenu.sync(draft, caretIndex);
    mention.sync(draft, caretIndex);
    slash.sync(draft, caretIndex);
  }

  function onDraftKeyUp(event: KeyboardEvent<ComposerInputElement>) {
    if (event.key === "Escape") return;
    rememberCaret(event.currentTarget.selectionStart);
    syncTokens(event.currentTarget.value, event.currentTarget.selectionStart);
  }

  async function onDraftKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (mention.handleKeyDown(event)) return;
    if (suggestionInput.handleSuggestionKey(event)) return;
    if (props.onQueueKey?.(event) === true) return;
    const goesNext = sendKeys.sendsAndGoesNext(event);
    const intent = goesNext ? "send" : sendKeys.intentOf(event, props.draft);
    if (extensionResolving) {
      if (intent !== undefined) event.preventDefault();
      return;
    }
    if (intent === undefined) return;
    event.preventDefault();
    if (await resolveExtensionReference(props.draft)) return;
    send(intent === "send-other", goesNext);
  }

  /**
   * Paste images as ordinary attachments. The clipboard is read only
   * when the selected provider and model honestly accept images; otherwise the
   * bytes stay unread and the caller is told why. Non-image clipboard content
   * is never consumed, so ordinary text paste keeps working.
   */
  function onDraftPaste(event: ClipboardEvent<ComposerInputElement>) {
    if (props.attachmentBusy === true) return;
    if (!clipboardHasImage(event.clipboardData)) return;
    if (imageAttachment.kind === "unavailable") {
      event.preventDefault();
      props.onImagePasteRejected?.(imageAttachment.reason);
      return;
    }
    const selection = collectPastedImages(event.clipboardData);
    if (selection.files.length === 0 && selection.rejected.length === 0) return;
    event.preventDefault();
    for (const rejection of selection.rejected) {
      props.onImagePasteRejected?.(`${rejection.displayName}: ${rejection.reason}`);
    }
    for (const file of selection.files) props.onFileSelected(file);
  }

  const pageThread = props.pageThread;
  const chips = (
    <>
      <TrackerReferenceComposerHints draft={props.draft} />
      {pageThread === undefined ? null : (
        <ul
          aria-label="What Navigator sees"
          className="composer-chips folderless-composer__selections"
        >
          <li
            aria-label={`Navigator sees ${pageThread.title}${
              pageThread.leftOut === undefined ? "" : `. ${pageThread.leftOut}`
            }`}
            className="chip folderless-composer__selection min-w-0"
          >
            <span className="truncate">Sees: {pageThread.title}</span>
            {pageThread.leftOut === undefined ? null : (
              <span className="folderless-composer__selection-receipt">{pageThread.leftOut}</span>
            )}
            <OctantButton
              aria-label={`Stop showing ${pageThread.title} to Navigator`}
              className="chip-x shrink-0 window-no-drag"
              onClick={pageThread.onRemove}
              type="button"
              variant="bare"
            >
              <X aria-hidden="true" size={12} />
            </OctantButton>
          </li>
        </ul>
      )}
      <FolderlessPendingAttachments
        attachments={props.pendingAttachments ?? []}
        removeDisabled={props.attachmentRemovalDisabled}
        {...(props.onRemoveAttachment === undefined ? {} : { onRemove: props.onRemoveAttachment })}
      />
      {(props.pendingPreviewSelections ?? []).length > 0 ? (
        <ul
          aria-label="Attached preview selections"
          className="composer-chips folderless-composer__selections"
        >
          {(props.pendingPreviewSelections ?? []).map((selection) => (
            <li key={String(selection.id)} className="chip folderless-composer__selection">
              <span>{selection.displayName}</span>
              {props.onRemovePreviewSelection === undefined ? null : (
                <OctantButton
                  aria-label={`Remove ${selection.displayName} selection`}
                  className="chip-x window-no-drag"
                  onClick={() => props.onRemovePreviewSelection?.(selection.id)}
                  type="button"
                  variant="bare"
                >
                  <X aria-hidden="true" size={12} />
                </OctantButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {(props.pendingCanvasSelections ?? []).length > 0 ? (
        <ul
          aria-label="Attached artifact selections"
          className="composer-chips folderless-composer__selections"
        >
          {(props.pendingCanvasSelections ?? []).map((selection) => (
            <li key={String(selection.id)} className="chip folderless-composer__selection">
              <span>{selection.displayName}</span>
              {props.onRemoveCanvasSelection === undefined ? null : (
                <OctantButton
                  aria-label={`Remove ${selection.displayName} artifact selection`}
                  className="chip-x window-no-drag"
                  onClick={() => props.onRemoveCanvasSelection?.(selection.id)}
                  type="button"
                  variant="bare"
                >
                  <X aria-hidden="true" size={12} />
                </OctantButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {(props.pendingExtensionSelections ?? []).length > 0 ? (
        <ul
          aria-label="Selected extensions"
          className="composer-chips folderless-composer__selections"
        >
          {(props.pendingExtensionSelections ?? []).map((item) => (
            <li key={item.reference} className="chip folderless-composer__selection">
              <span>{item.label}</span>
              <span className="folderless-composer__selection-receipt">
                {item.status.kind === "selected"
                  ? "Selection verified"
                  : `Blocked: ${item.status.reason}`}
              </span>
              {props.onRemoveExtensionSelection === undefined ? null : (
                <OctantButton
                  aria-label={`Remove ${item.label} extension`}
                  className="chip-x window-no-drag"
                  onClick={() => props.onRemoveExtensionSelection?.(item.reference)}
                  type="button"
                  variant="bare"
                >
                  <X aria-hidden="true" size={12} />
                </OctantButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  const input = (
    <ComposerInput
      typedScope={props.typedScope}
      recall={props.recall}
      // A large paste attaches even while another upload runs; uploads queue.
      onPasteAsFile={
        props.readOnly === true
          ? undefined
          : (file: File) => {
              const answer = props.onFileSelected(file);
              return answer instanceof Promise
                ? answer.then((result) => (result.status === "refused" ? result.reason : undefined))
                : answer.status === "refused"
                  ? answer.reason
                  : undefined;
            }
      }
      inlineChips={mention.inlineChips}
      renderAgentChip={atMenu.renderAgentChip}
      aria-activedescendant={
        atMenu.active !== undefined
          ? `${atMenu.listId}-${atMenu.active.id}`
          : slash.active !== undefined
            ? `${slash.listId}-${slash.active.id}`
            : activeMention === undefined
              ? undefined
              : `${mentionListId}-${activeMention}`
      }
      aria-autocomplete={
        props.threadMentions === undefined &&
        !slash.offered &&
        props.onResolveExtensionReference === undefined
          ? undefined
          : "list"
      }
      aria-controls={
        atMenu.open
          ? atMenu.listId
          : slash.open
            ? slash.listId
            : mention.listed
              ? mentionListId
              : undefined
      }
      aria-describedby={statusId}
      aria-expanded={
        props.threadMentions === undefined &&
        !slash.offered &&
        props.onResolveExtensionReference === undefined
          ? undefined
          : atMenu.open || slash.open || mention.listed
      }
      autoFocus={props.readOnly !== true}
      className="composer-input window-no-drag"
      onChange={(event) => {
        setSendError(undefined);
        props.onDraftChange(event.currentTarget.value);
        rememberCaret(event.currentTarget.selectionStart);
        syncTokens(event.currentTarget.value, event.currentTarget.selectionStart);
      }}
      onClick={(event) => {
        rememberCaret(event.currentTarget.selectionStart);
        syncTokens(event.currentTarget.value, event.currentTarget.selectionStart);
      }}
      onKeyDown={onDraftKeyDown}
      onKeyUp={onDraftKeyUp}
      onPaste={onDraftPaste}
      aria-description={suggestionInput.hint}
      data-suggested={suggestionInput.suggested ? "true" : undefined}
      suggestion={suggestionInput.offer}
      placeholder={
        suggestionInput.suggested || props.messagePlaceholder === undefined
          ? suggestionInput.placeholder
          : props.messagePlaceholder
      }
      {...archivedComposerInput(props.archived === true)}
      ref={messageRef}
      value={props.draft}
    />
  );

  const typeahead = (
    <>
      <ComposerSlashTypeahead controller={slash} />
      {mention.open ? (
        <ThreadMentionTypeahead
          activeIndex={mention.activeIndex}
          {...(props.threadMentions?.busy === undefined ? {} : { busy: props.threadMentions.busy })}
          candidates={mentionCandidates}
          listId={mentionListId}
          onChoose={mention.choose}
          onChooseTracker={mention.chooseTracker}
          trackers={mention.trackers}
          onHover={mention.setActiveIndex}
        />
      ) : null}
    </>
  );

  const rowAttach = (
    <ComposerAttachButton
      storage={props.storage}
      busy={props.attachmentBusy}
      refusedReason={attachment.kind === "unavailable" ? attachment.reason : undefined}
      onRefused={setAttachmentNotice}
      onFileSelected={(file) => {
        setAttachmentNotice(undefined);
        props.onFileSelected(file);
      }}
    />
  );
  const rowExtras = (
    <>
      {props.imageGeneration === undefined ? null : (
        <ImageGenerationAction
          client={props.imageGeneration.client}
          {...(props.imageGeneration.onOpenSettings === undefined
            ? {}
            : { onOpenSettings: props.imageGeneration.onOpenSettings })}
          presentation="menu"
          profiles={props.imageGeneration.profiles}
          scopeId={props.imageGeneration.scopeId}
          threadKind="thread.text"
        />
      )}
      <FolderlessResearchControl
        disabled={settingsLocked}
        enabled={props.research.enabled}
        onChange={props.onResearchChange}
        routing={props.research.routing}
      />
    </>
  );

  const rowModel = (
    <>
      {props.providerGroups !== undefined && props.onSelectModel !== undefined ? (
        <ComposerModelPicker
          ariaLabel="Provider and model"
          disabled={settingsLocked}
          groups={props.providerGroups}
          onSelect={props.onSelectModel}
          agentsChoice={props.agentsChoice}
          {...(props.modelOptions === undefined ? {} : { modelOptions: props.modelOptions })}
          {...(props.onModelOptionChange === undefined
            ? {}
            : { onModelOptionChange: props.onModelOptionChange })}
          {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
          {...(props.selectedModelId === undefined
            ? {}
            : { selectedModelId: props.selectedModelId })}
          {...(props.selectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
        />
      ) : (
        <>
          {props.provider.options.length > 1 ? (
            <label htmlFor={providerId}>
              <span className="visually-hidden">Provider</span>
              <OctantSelectField
                disabled={settingsLocked}
                id={providerId}
                onValueChange={props.onProviderChange}
                options={props.provider.options}
                value={props.provider.value}
              />
            </label>
          ) : null}
          <label htmlFor={modelId}>
            <span className="visually-hidden">Model</span>
            <OctantSelectField
              disabled={settingsLocked}
              id={modelId}
              onValueChange={props.onModelChange}
              options={props.model.options}
              value={props.model.value}
            />
          </label>
        </>
      )}
      {hasModelOptionControls ? (
        <ComposerPanelMark
          action="Model options"
          align="end"
          disabled={settingsLocked}
          icon={<SlidersHorizontal aria-hidden="true" size={16} />}
          menuKey="text-model-options"
          onOpenChange={setModelOptionsOpen}
          open={modelOptionsOpen}
          panelClassName="folderless-composer__model-options-panel"
          set={
            anyModelOptionSet || props.poolActive === true
              ? { name: "Model options", label: "Model options, changed" }
              : undefined
          }
          side="top"
          title="Model options"
        >
          {optionsSurfaceModelOptions.map((option) => (
            <label className="folderless-composer__model-option" key={option.id}>
              <span>{option.displayName}</span>
              <OctantSelectField
                disabled={settingsLocked}
                onValueChange={(value) =>
                  props.onModelOptionChange?.(
                    option.id,
                    value === MODEL_OPTION_DEFAULT_ID ? undefined : value,
                  )
                }
                options={[
                  { id: MODEL_OPTION_DEFAULT_ID, label: "Default" },
                  ...option.values.map((value) => ({ id: value, label: value })),
                ]}
                value={
                  option.value !== undefined && option.values.includes(option.value)
                    ? option.value
                    : MODEL_OPTION_DEFAULT_ID
                }
              />
            </label>
          ))}
          {props.poolControl}
        </ComposerPanelMark>
      ) : null}
    </>
  );
  const rowDictate = (
    <ComposerVoiceButton
      onTranscript={(append) => props.onDraftChange(append(props.draft))}
      scope={props.typedScope ?? TEXT_COMPOSER_SCOPE}
    />
  );

  return (
    <ThreadComposer
      readOnly={props.readOnly === true}
      stash={props.readOnly === true ? undefined : props.stash}
      queue={props.queue}
      {...(props.pendingHandoff === undefined ? {} : { pendingHandoff: props.pendingHandoff })}
      {...(props.threadBusy === undefined ? {} : { threadBusy: props.threadBusy })}
      presentation="follow-up"
      {...(props.info === undefined ? {} : { info: props.info })}
      ariaLabel="Thread composer"
      chips={chips}
      className={`thread-composer folderless-composer thread-column${props.isSending ? " folderless-composer--running" : ""}`}
      {...(props.threadDropKey === undefined ? {} : { threadDropKey: props.threadDropKey })}
      notices={[...(props.notices ?? []), ...status.notices]}
      description={status.text}
      progress={status.progress}
      statusId={statusId}
      input={input}
      label={{
        className: "folderless-composer__message-field",
        text: "Message",
        textClassName: "visually-hidden",
      }}
      row={{
        attach: rowAttach,
        extras: rowExtras,
        model: rowModel,
        dictate: rowDictate,
        actions: {
          kind: "send-or-stop",
          sending: props.isSending,
          send: {
            ariaLabel:
              props.whileTurnRuns !== undefined
                ? props.whileTurnRuns === "queue"
                  ? "Queue for the next turn"
                  : "Send into the running turn"
                : props.queueing === true || props.isSending
                  ? "Queue message"
                  : "Send message",
            disabledReason: sendDisabledReason,
            empty: trimmedDraft.length === 0,
            onSend: () => send(),
          },
          stop: {
            ariaLabel: props.stopping === true ? "Stopping response…" : "Stop response",
            disabledReason: stopDisabledReason,
            onStop: () => props.onStop?.(),
            forceStop:
              props.onForceStop === undefined ? undefined : { onForceStop: props.onForceStop },
          },
        },
      }}
      typeahead={atMenu.open ? <ComposerAtTypeahead controller={atMenu} /> : typeahead}
    />
  );
}

/** The files a folderless composer holds, each a chip that opens what it names. */
function FolderlessPendingAttachments(props: {
  readonly attachments: NonNullable<FolderlessComposerProps["pendingAttachments"]>;
  readonly removeDisabled: boolean | undefined;
  readonly onRemove?: (attachmentId: FolderlessAttachmentId) => void;
}) {
  const { attachments, onRemove } = props;
  const staged = useMemo(
    () =>
      attachments.map((attachment) => ({
        id: String(attachment.id),
        name: attachment.displayName,
        ...(attachment.file === undefined ? {} : { file: attachment.file }),
      })),
    [attachments],
  );
  const entries = useStagedFileAttachments(staged);
  return (
    <AttachmentStrip
      attachments={entries}
      label="Attached files"
      {...(onRemove === undefined
        ? {}
        : {
            onRemove: (id: string) => {
              const removed = attachments.find((attachment) => String(attachment.id) === id);
              if (removed !== undefined) onRemove(removed.id);
            },
          })}
      placement="composer"
      {...(props.removeDisabled === undefined ? {} : { removeDisabled: props.removeDisabled })}
    />
  );
}

function composeStatus(input: {
  readonly attachment: FolderlessComposerAttachmentCapability;
  readonly imageAttachment?: FolderlessComposerAttachmentCapability;
  readonly isSending: boolean;
  readonly mentionNotice: ReturnType<typeof useDismissibleMessage>;
  readonly research: FolderlessComposerResearchBackend;
  readonly sendDisabledReason?: string | undefined;
  readonly sendHeldReason: string | undefined;
  readonly sendError?: string | undefined;
  readonly sendPending: boolean;
  readonly attachmentRefusal?: string | undefined;
  readonly onDismissAttachmentRefusal: () => void;
  readonly onDismissSendError: () => void;
  readonly stopDisabledReason?: string | undefined;
  readonly whileTurnRuns?: "steer" | "queue";
}): {
  readonly text: string;
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
  readonly progress: ComposerProgress | undefined;
} {
  // Quiet messages are the prompt's description for assistive technology and
  // are never drawn. A refusal, a failure or a fact that stays until it is
  // resolved is the pill at the box. What comes and goes by itself (sending, a
  // response streaming) is progress: one quiet line, never a pill.
  const quiet: string[] = [];
  const notices: ComposerNoticeItem[] = [];
  if (input.sendHeldReason !== undefined) {
    notices.push({
      key: "send-held",
      holdsSend: true,
      tone: "warning",
      role: "status",
      text: input.sendHeldReason,
    });
  }
  if (input.attachment.kind === "unavailable") quiet.push(input.attachment.reason);
  // The image notice is only worth saying when attachments are otherwise
  // available; a provider that takes no attachments at all already said so.
  if (input.attachment.kind === "supported" && input.imageAttachment?.kind === "unavailable") {
    quiet.push(input.imageAttachment.reason);
  }
  if (input.mentionNotice.message !== undefined) {
    notices.push({
      key: "mention",
      tone: "warning",
      text: input.mentionNotice.message,
      onDismiss: input.mentionNotice.dismiss,
    });
  }
  if (input.research.kind === "unavailable") {
    notices.push({
      key: "research",
      tone: "warning",
      title: "Research unavailable",
      text: input.research.reason,
    });
  } else if (input.research.kind === "selected") {
    quiet.push(
      `Research uses ${input.research.backend === "searxng" ? "Octant web search" : "provider-native research"}.`,
    );
  }
  if (input.attachmentRefusal !== undefined) {
    notices.push({
      key: "attachment-refusal",
      tone: "warning",
      text: input.attachmentRefusal,
      onDismiss: input.onDismissAttachmentRefusal,
    });
  }
  if (input.sendError !== undefined) {
    notices.push({
      key: "send-error",
      tone: "danger",
      text: input.sendError,
      onDismiss: input.onDismissSendError,
    });
  }
  let progress: ComposerProgress | undefined;
  if (input.sendPending) {
    progress = { text: "Sending message…" };
  } else if (input.isSending && input.stopDisabledReason !== undefined) {
    progress = { text: input.stopDisabledReason };
  } else if (input.isSending) {
    // The Stop control already says a response is running.
    progress = {
      text:
        input.whileTurnRuns === "steer"
          ? "Response is streaming. Sending puts your message into the running turn."
          : input.whileTurnRuns === "queue"
            ? "Response is streaming. Sending queues your message for the next turn."
            : "Response is streaming. Sending adds your message to the queue.",
      quiet: true,
    };
  } else if (input.sendDisabledReason !== undefined && input.sendHeldReason === undefined) {
    quiet.push(input.sendDisabledReason);
  }
  const messages = [...new Set(quiet)];
  return {
    text:
      messages.length > 0
        ? messages.join(" ")
        : notices.length > 0 || progress !== undefined
          ? ""
          : "Ready to send.",
    notices,
    progress,
  };
}

/** The menu's word for research that is not running. */
const RESEARCH_OFF = "off";

const RESEARCH_ROUTINGS: ReadonlyArray<{
  readonly id: FolderlessComposerResearchRouting;
  readonly label: string;
}> = [
  { id: "automatic", label: "Automatic" },
  { id: "searxng", label: "Octant web search" },
  { id: "provider-native", label: "Provider-native" },
];

/**
 * Web research, in the plus menu: off, or how it searches. While it is on the
 * row says so, and pressing that mark turns it off.
 */
function FolderlessResearchControl(props: {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly routing: FolderlessComposerResearchRouting;
  readonly onChange: FolderlessComposerProps["onResearchChange"];
}) {
  useRegisterComposerMenuAction("text-web-research", {
    disabled: props.disabled,
    icon: <Globe size={16} />,
    label: "Web research",
    onSelect: () => undefined,
    choices: {
      value: props.enabled ? props.routing : RESEARCH_OFF,
      options: [{ id: RESEARCH_OFF, label: "Off" }, ...RESEARCH_ROUTINGS],
      onChange: (value) => {
        const routing = RESEARCH_ROUTINGS.find((option) => option.id === value)?.id;
        props.onChange({ enabled: routing !== undefined, routing: routing ?? props.routing });
      },
    },
  });
  if (!props.enabled) return null;
  const how = RESEARCH_ROUTINGS.find((option) => option.id === props.routing)?.label;
  return (
    <ComposerMark
      disabled={props.disabled}
      icon={<Globe aria-hidden="true" size={16} />}
      label="Web research on, turn off"
      name="Web research"
      onPress={() => props.onChange({ enabled: false, routing: props.routing })}
      title={`Web research is on (${how ?? "Automatic"}). Press to turn it off.`}
    />
  );
}

import { openNextWaitingThread } from "../shell/nextWaitingNavigation";
import type { SentPrompt } from "../composer/sentPrompts";
import { useComposerCompactionSend } from "../context/composerContextMeterScope";
import {
  ComposerAtTypeahead,
  composerProviderMentions,
  useComposerAtMenu,
} from "../composer/useComposerAtMenu";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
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
import { Globe, Slash, SlidersHorizontal, X } from "../ui/icons";
import type { ChatAttachmentId } from "@octant/contracts/chat";
import type { ProjectId } from "@octant/contracts";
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
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ThreadComposer, type ComposerPendingHandoff } from "../composer/ThreadComposer";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import type { ComposerNoticeItem, ComposerProgress } from "../composer/ComposerNotice";
import { appendTranscript } from "../voice/appendTranscript";
import {
  ComposerModelPicker,
  isComposerReasoningOption,
  type ComposerAgentsChoice,
} from "../providers/ComposerModelPicker";
import { useOctantCommands } from "../palette/CommandRegistry";
import { useComposerSuggestionInput } from "../composer/useComposerSuggestionInput";
import {
  composerProviderCommands,
  providerCommandEntries,
} from "../composer/useComposerSlashCommands";
import { useComposerArtifactCommands } from "../composer/artifactCommands";
import {
  applySlashCommandToken,
  filterOctantCommands,
  parseSlashCommandToken,
  type OctantCommand,
  type SlashCommandToken,
} from "../palette/commandModel";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { useComposerSendKeys } from "../composer/composerSendKey";

export type ChatComposerResearchRouting = "automatic" | "searxng" | "provider-native";

export interface ChatComposerOption {
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly id: string;
  readonly label: string;
}

export interface ChatComposerSelection {
  readonly options: ReadonlyArray<ChatComposerOption>;
  readonly value: string;
}

export type ChatComposerAttachmentCapability =
  | { readonly kind: "supported" }
  | { readonly kind: "unavailable"; readonly reason: string };

export type ChatComposerResearchBackend =
  | { readonly kind: "disabled" }
  | { readonly kind: "selected"; readonly backend: "searxng" | "provider-native" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface ChatComposerResearch {
  readonly backend: ChatComposerResearchBackend;
  readonly enabled: boolean;
  readonly routing: ChatComposerResearchRouting;
}

/**
 * One selectable option the selected model declares (effort, reasoning, speed
 * tier). `value` is the thread's current choice; absent means provider default.
 */
export interface ChatComposerModelOption {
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

export type ChatFileSelectionResult =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly reason: string };

export interface ChatComposerProps {
  /** What the empty box says before the thread's first message, in place of "Reply…". */
  readonly firstMessagePlaceholder?: string;
  /** The draft this composer holds (see `threadDraftScope`). */
  readonly typedScope?: string | undefined;
  /** This thread's sent prompts, newest first, for ArrowUp recall. */
  readonly recall?: ReadonlyArray<SentPrompt> | undefined;
  readonly stash?: ComposerStashBinding | undefined;
  readonly readOnly?: boolean;
  /** A side conversation has no agent tools. */
  readonly agentThreadId?: string | null;
  readonly benchmarkProjectId?: ProjectId | undefined;
  /** Caller-owned pending text. The component never persists or clears this value itself. */
  readonly draft: string;
  /** Restored caret for this thread. Applied when `caretRestoreKey` changes. */
  readonly caretIndex?: number;
  /** Identity of the thread whose caret should be restored, typically its id. */
  readonly caretRestoreKey?: string;
  readonly onCaretIndexChange?: (caretIndex: number) => void;
  readonly isSending: boolean;
  readonly model: ChatComposerSelection;
  readonly onDraftChange: (draft: string, caretIndex?: number) => void;
  /** Receives the browser-selected File only; file paths are not accepted or exposed. */
  /**
   * Takes a chosen, dropped or pasted file and reports whether Chat accepted
   * it or refused it with a reason.
   */
  readonly onFileSelected: (
    file: File,
  ) => ChatFileSelectionResult | Promise<ChatFileSelectionResult>;
  readonly onModelChange: (modelId: string) => void;
  readonly onProviderChange: (providerId: string) => void;
  readonly onResearchEnabledChange: (enabled: boolean) => void;
  readonly onResearchRoutingChange: (routing: ChatComposerResearchRouting) => void;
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
  /** The thread's info panel and its button, in the strip above the box. */
  readonly info?: ReactNode;
  readonly queueing?: boolean;
  readonly threadBusy?: boolean;
  readonly provider: ChatComposerSelection;
  readonly research: ChatComposerResearch;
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
  readonly attachment?: ChatComposerAttachmentCapability;
  /**
   * Image-specific capability. Pasting an image is offered only while
   * this is `supported`; an unavailable provider/model keeps the clipboard
   * bytes unread and surfaces the host's reason instead.
   */
  readonly imageAttachment?: ChatComposerAttachmentCapability;
  /** Called with a user-facing reason when a pasted image was not attached. */
  readonly onImagePasteRejected?: (reason: string) => void;
  readonly attachmentBusy?: boolean;
  readonly pendingAttachments?: ReadonlyArray<{
    readonly id: ChatAttachmentId;
    readonly displayName: string;
    /** The file as the person attached it, which its chip opens. */
    readonly file?: File;
  }>;
  readonly attachmentRemovalDisabled?: boolean;
  readonly onRemoveAttachment?: (attachmentId: ChatAttachmentId) => void;
  /**
   * Explicit, source-versioned preview selections attached as agent context.
   * Each is separately removable before send; the host reauthorizes the
   * opaque target and rechecks the source version at send time.
   */
  readonly pendingPreviewSelections?: ReadonlyArray<PreviewContextSelection>;
  readonly onRemovePreviewSelection?: (selectionId: PreviewContextSelectionId) => void;
  readonly pendingCanvasSelections?: ReadonlyArray<CanvasContextSelection>;
  readonly onRemoveCanvasSelection?: (selectionId: CanvasContextSelectionId) => void;
  readonly pendingExtensionSelections?: ReadonlyArray<ChatComposerExtensionSelection>;
  readonly onRemoveExtensionSelection?: (reference: string) => void;
  readonly threadMentions?: ChatComposerThreadMentions;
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
  /** Model options declared by the selected model, rendered beside the picker. */
  readonly modelOptions?: ReadonlyArray<ChatComposerModelOption>;
  /** `undefined` clears the option back to the provider default. */
  readonly onModelOptionChange?: (optionId: string, value: string | undefined) => void;
  /** The thread's choice of the model its agents run on, for the picker's Agents row. */
  readonly agentsChoice?: ComposerAgentsChoice | undefined;
  readonly onResolveExtensionReference?: (draft: string) => Promise<boolean>;
  readonly sendDisabledReason?: string;
  readonly statusMessage?: string;
  /** More for the notice card above the box: the draft's own provenance. */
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
 * The `#thread` mention surface is shared with the Code composer, so its chip
 * and wiring shapes live beside the picker itself. These aliases keep the
 * composer's published prop names stable for existing callers.
 */
export type ChatComposerThreadMentionChip = ThreadMentionChip;
export type ChatComposerThreadMentions = ThreadMentions;

export type ChatComposerExtensionSelection = ComposerExtensionSelection;

export function ChatComposer(props: ChatComposerProps) {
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
  const researchRoutingId = useId();
  const mentionListId = useId();
  const commandListId = useId();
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
  // `/` commands come from the host command registry mounted by the shell. A
  // skill only appears when this composer actually has the host's draft
  // resolution path, because that path — not this list — decides whether the
  // reference is allowed. The thread's provider's own commands follow,
  // labelled as its own; choosing one writes `/name ` into the draft, which is
  // sent to the runtime as the prompt, as in Work and Code.
  const offeredCommands = [
    ...useOctantCommands().filter((command) => command.action.kind === "run"),
    ...useComposerArtifactCommands(),
    ...providerCommandEntries(
      composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
    ),
  ];
  const atMenu = useComposerAtMenu({
    agentScope:
      props.agentThreadId === null ? undefined : { mode: "chat", threadId: props.agentThreadId },
    modelGroups: props.agentThreadId === null ? undefined : props.providerGroups,
    provider: composerProviderMentions(props.providerGroups, props.selectedProviderInstanceId),
    draft: props.draft,
    onDraftChange: props.onDraftChange,
    textarea: () => messageRef.current,
    ...(props.onResolveExtensionReference === undefined
      ? {}
      : { onResolveExtensionReference: resolveExtensionReference }),
  });
  const [commandToken, setCommandToken] = useState<SlashCommandToken | undefined>(undefined);
  const [activeCommandIndex, setActiveCommandIndex] = useState(0);
  const commandMatches =
    commandToken === undefined ? [] : filterOctantCommands(offeredCommands, commandToken.query);
  const commandOpen = offeredCommands.length > 0 && commandToken !== undefined;
  const activeCommand = commandOpen ? commandMatches[activeCommandIndex] : undefined;
  const trimmedDraft = props.draft.trim();
  const sendKeys = useComposerSendKeys();
  const baseSendDisabledReason =
    props.sendDisabledReason ??
    (trimmedDraft.length === 0 ? "Enter a message before sending." : undefined);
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
  const modelOptionsRef = useRef<HTMLDivElement>(null);
  const [modelOptionsOffset, setModelOptionsOffset] = useState(4);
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
  const status = composeStatus({
    attachment,
    imageAttachment,
    research: props.research.backend,
    sendDisabledReason,
    sendError,
    sendPending,
    statusMessage:
      props.statusMessage ??
      (attachment.kind === "unavailable" && attachment.reason === attachmentNotice
        ? attachmentNotice
        : undefined),
    stopDisabledReason,
    isSending: props.isSending,
    ...(props.whileTurnRuns === undefined ? {} : { whileTurnRuns: props.whileTurnRuns }),
    ...(props.threadMentions?.statusMessage === undefined
      ? {}
      : { mentionMessage: props.threadMentions.statusMessage }),
  });
  // The full status text stays the prompt's description for assistive
  // technology and is never drawn; only actionable state (errors, streaming)
  // is a card above the box, and announces itself there.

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
    if (sendDisabledReason !== undefined || sendHeld) return;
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

  /**
   * Recompute the `/` token after every edit or caret move, for the same reason
   * the `#` token is derived rather than stored: the draft is caller-owned, so
   * the composer can never believe a typeahead is open over text that changed
   * underneath it.
   */
  function syncCommandToken(draft: string, caretIndex: number | null) {
    if (offeredCommands.length === 0) return;
    const next = parseSlashCommandToken(draft, caretIndex);
    if (
      next?.start === commandToken?.start &&
      next?.end === commandToken?.end &&
      next?.query === commandToken?.query
    ) {
      return;
    }
    setCommandToken(next);
    setActiveCommandIndex(0);
  }

  function syncTokens(draft: string, caretIndex: number | null) {
    atMenu.sync(draft, caretIndex);
    mention.sync(draft, caretIndex);
    syncCommandToken(draft, caretIndex);
  }

  /**
   * Run a chosen command.
   *
   * The `/` token is removed first so the draft keeps only the user's prose. A
   * `run` command invokes the callback the ordinary control already uses; an
   * `address` command hands its reference to the host's draft resolution path,
   * which resolves, authorizes, and reports the outcome as an ordinary composer
   * receipt. Neither branch performs the action itself.
   */
  function chooseCommand(command: OctantCommand) {
    if (commandToken === undefined || extensionResolving) return;
    const removed = applySlashCommandToken(props.draft, commandToken);
    const written = command.action.kind === "address" ? providerCommandText(command) : undefined;
    const applied =
      written === undefined
        ? removed
        : {
            draft: `${removed.draft.slice(0, removed.caretIndex)}${written}${removed.draft.slice(removed.caretIndex)}`,
            caretIndex: removed.caretIndex + written.length,
          };
    props.onDraftChange(applied.draft, applied.caretIndex);
    rememberCaret(applied.caretIndex);
    setCommandToken(undefined);
    setActiveCommandIndex(0);
    queueMicrotask(() => {
      const message = messageRef.current;
      if (message === null) return;
      message.focus();
      message.setSelectionRange(applied.caretIndex, applied.caretIndex);
      rememberCaret(applied.caretIndex);
    });
    if (command.action.kind === "run") {
      command.action.run();
      return;
    }
    if (written !== undefined) return;
    void resolveExtensionReference(command.action.reference);
  }

  function onDraftKeyUp(event: KeyboardEvent<ComposerInputElement>) {
    if (event.key === "Escape") return;
    rememberCaret(event.currentTarget.selectionStart);
    syncTokens(event.currentTarget.value, event.currentTarget.selectionStart);
  }

  const commandListbox = useOctantListbox({
    activeIndex: activeCommandIndex,
    allowHomeEnd: false,
    allowTabActivate: true,
    count: commandOpen ? commandMatches.length : 0,
    disabled: !commandOpen,
    onActivate: (index) => {
      const command = commandMatches[index];
      if (command !== undefined) chooseCommand(command);
    },
    onActiveIndexChange: setActiveCommandIndex,
    onDismiss: commandOpen ? () => setCommandToken(undefined) : undefined,
  });

  async function onDraftKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (commandListbox.handleKeyDown(event)) return;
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
        <ul aria-label="What Navigator sees" className="composer-chips chat-composer__selections">
          <li
            aria-label={`Navigator sees ${pageThread.title}${
              pageThread.leftOut === undefined ? "" : `. ${pageThread.leftOut}`
            }`}
            className="chip chat-composer__selection min-w-0"
          >
            <span className="truncate">Sees: {pageThread.title}</span>
            {pageThread.leftOut === undefined ? null : (
              <span className="chat-composer__selection-receipt">{pageThread.leftOut}</span>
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
      <ChatPendingAttachments
        attachments={props.pendingAttachments ?? []}
        removeDisabled={props.attachmentRemovalDisabled}
        {...(props.onRemoveAttachment === undefined ? {} : { onRemove: props.onRemoveAttachment })}
      />
      {(props.pendingPreviewSelections ?? []).length > 0 ? (
        <ul
          aria-label="Attached preview selections"
          className="composer-chips chat-composer__selections"
        >
          {(props.pendingPreviewSelections ?? []).map((selection) => (
            <li key={String(selection.id)} className="chip chat-composer__selection">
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
          aria-label="Attached canvas selections"
          className="composer-chips chat-composer__selections"
        >
          {(props.pendingCanvasSelections ?? []).map((selection) => (
            <li key={String(selection.id)} className="chip chat-composer__selection">
              <span>{selection.displayName}</span>
              {props.onRemoveCanvasSelection === undefined ? null : (
                <OctantButton
                  aria-label={`Remove ${selection.displayName} canvas selection`}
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
        <ul aria-label="Selected extensions" className="composer-chips chat-composer__selections">
          {(props.pendingExtensionSelections ?? []).map((item) => (
            <li key={item.reference} className="chip chat-composer__selection">
              <span>{item.label}</span>
              <span className="chat-composer__selection-receipt">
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
          : activeCommand !== undefined
            ? `${commandListId}-${activeCommand.id}`
            : activeMention === undefined
              ? undefined
              : `${mentionListId}-${activeMention}`
      }
      aria-autocomplete={
        props.threadMentions === undefined &&
        offeredCommands.length === 0 &&
        props.onResolveExtensionReference === undefined
          ? undefined
          : "list"
      }
      aria-controls={
        atMenu.open
          ? atMenu.listId
          : commandOpen
            ? commandListId
            : mention.listed
              ? mentionListId
              : undefined
      }
      aria-describedby={statusId}
      aria-expanded={
        props.threadMentions === undefined &&
        offeredCommands.length === 0 &&
        props.onResolveExtensionReference === undefined
          ? undefined
          : atMenu.open || commandOpen || mention.listed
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
        suggestionInput.suggested || props.firstMessagePlaceholder === undefined
          ? suggestionInput.placeholder
          : props.firstMessagePlaceholder
      }
      ref={messageRef}
      value={props.draft}
    />
  );

  const typeahead = (
    <>
      {commandOpen ? (
        <div className="chat-composer__command-typeahead">
          {commandMatches.length === 0 ? (
            <p className="chat-composer__command-empty" role="status">
              No commands match. Leaving this as ordinary text.
            </p>
          ) : (
            <OctantListbox
              aria-label="Commands you can run"
              as="ul"
              className="chat-composer__command-list"
              id={commandListId}
            >
              {commandMatches.map((command, index) => (
                <li className="chat-composer__command-option" key={command.id} role="presentation">
                  <OctantListboxOption
                    id={`${commandListId}-${command.id}`}
                    onClick={() => chooseCommand(command)}
                    onMouseEnter={() => setActiveCommandIndex(index)}
                    selected={index === activeCommandIndex}
                    size="sm"
                    variant={index === activeCommandIndex ? "secondary" : "ghost"}
                  >
                    <Slash aria-hidden="true" size={16} />
                    <span>{command.title}</span>
                    <span className="chat-composer__command-meta">
                      {command.detail === undefined
                        ? command.group
                        : `${command.group} · ${command.detail}`}
                    </span>
                  </OctantListboxOption>
                </li>
              ))}
            </OctantListbox>
          )}
        </div>
      ) : null}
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
      busy={props.attachmentBusy}
      refusedReason={attachment.kind === "unavailable" ? attachment.reason : undefined}
      onRefused={setAttachmentNotice}
      onFileSelected={(file) => {
        setAttachmentNotice(undefined);
        props.onFileSelected(file);
      }}
    />
  );
  const rowLeading = (
    <>
      <div className="chat-composer__leading">
        {props.imageGeneration === undefined ? null : (
          <ImageGenerationAction
            client={props.imageGeneration.client}
            {...(props.imageGeneration.onOpenSettings === undefined
              ? {}
              : { onOpenSettings: props.imageGeneration.onOpenSettings })}
            presentation="icon"
            profiles={props.imageGeneration.profiles}
            scopeId={props.imageGeneration.scopeId}
            threadKind="chat-thread"
          />
        )}
      </div>
      <div className="chat-composer__research">
        <OctantButton
          aria-label="Web research"
          aria-pressed={props.research.enabled}
          disabled={settingsLocked}
          onClick={() => props.onResearchEnabledChange(!props.research.enabled)}
          size="icon"
          title="Web research"
          type="button"
          variant="secondary"
        >
          <Globe aria-hidden="true" size={16} />
        </OctantButton>
        {props.research.enabled ? (
          <label htmlFor={researchRoutingId}>
            <span className="visually-hidden">Research routing</span>
            <OctantSelectField
              disabled={settingsLocked}
              id={researchRoutingId}
              onValueChange={(value) =>
                props.onResearchRoutingChange(value as ChatComposerResearchRouting)
              }
              options={[
                { id: "automatic", label: "Automatic" },
                { id: "searxng", label: "Octant web search" },
                { id: "provider-native", label: "Provider-native" },
              ]}
              value={props.research.routing}
            />
          </label>
        ) : null}
      </div>
    </>
  );

  // The trailing run under the box reads context ring, then model, the same
  // on every surface. The microphone is in the box, beside send.
  const rowTrailing = (
    <>
      <div className="chat-composer__selectors">
        {props.providerGroups !== undefined && props.onSelectModel !== undefined ? (
          <ComposerModelPicker
            ariaLabel="Provider and model"
            benchmarkScope={
              props.benchmarkProjectId === undefined
                ? undefined
                : { kind: "chat", projectId: props.benchmarkProjectId }
            }
            disabled={settingsLocked}
            groups={props.providerGroups}
            onSelect={props.onSelectModel}
            agentsChoice={props.agentsChoice}
            {...(props.modelOptions === undefined ? {} : { modelOptions: props.modelOptions })}
            {...(props.onModelOptionChange === undefined
              ? {}
              : { onModelOptionChange: props.onModelOptionChange })}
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
          <div className="chat-composer__model-options" ref={modelOptionsRef}>
            <OctantPopover
              align="start"
              className="chat-composer__model-options-panel"
              onOpenChange={(next) => {
                if (next) setModelOptionsOffset(composerClearance(modelOptionsRef.current));
                setModelOptionsOpen(next);
              }}
              open={modelOptionsOpen}
              side="top"
              sideOffset={modelOptionsOffset}
              title="Model options"
              trigger={
                <>
                  <SlidersHorizontal aria-hidden="true" size={16} />
                  {anyModelOptionSet ? (
                    <span aria-hidden="true" className="chat-composer__model-options-dot" />
                  ) : null}
                </>
              }
              {...(anyModelOptionSet ? { triggerDataAttributes: { "data-customized": true } } : {})}
              triggerDisabled={settingsLocked}
              triggerLabel="Model options"
              triggerVariant="ghost-icon"
            >
              {optionsSurfaceModelOptions.map((option) => (
                <label className="chat-composer__model-option" key={option.id}>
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
            </OctantPopover>
          </div>
        ) : null}
      </div>
    </>
  );
  const rowDictate = (
    <ComposerVoiceButton
      disabled={props.isSending}
      onTranscript={(transcript) =>
        props.onDraftChange(
          appendTranscript(props.typedScope ?? "chat-composer", props.draft, transcript),
        )
      }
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
      ariaLabel="Chat composer"
      chips={chips}
      className={`thread-composer chat-composer thread-column${props.isSending ? " chat-composer--running" : ""}`}
      {...(props.threadDropKey === undefined ? {} : { threadDropKey: props.threadDropKey })}
      notices={[...(props.notices ?? []), ...status.notices]}
      description={status.text}
      progress={status.progress}
      statusId={statusId}
      input={input}
      label={{
        className: "chat-composer__message-field",
        text: "Message",
        textClassName: "visually-hidden",
      }}
      row={{
        ariaLabel: "Composer controls",
        className: "chat-composer__bar",
        toolbar: true,
        attach: rowAttach,
        leading: rowLeading,
        trailing: rowTrailing,
        dictate: rowDictate,
        actions: {
          kind: "send-or-stop",
          cellClassName: "chat-composer__actions",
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

/** The files a Chat composer holds, each a chip that opens what it names. */
function ChatPendingAttachments(props: {
  readonly attachments: NonNullable<ChatComposerProps["pendingAttachments"]>;
  readonly removeDisabled: boolean | undefined;
  readonly onRemove?: (attachmentId: ChatAttachmentId) => void;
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
  readonly attachment: ChatComposerAttachmentCapability;
  readonly imageAttachment?: ChatComposerAttachmentCapability;
  readonly isSending: boolean;
  readonly mentionMessage?: string | undefined;
  readonly research: ChatComposerResearchBackend;
  readonly sendDisabledReason?: string | undefined;
  readonly sendError?: string | undefined;
  readonly sendPending: boolean;
  readonly statusMessage?: string | undefined;
  readonly stopDisabledReason?: string | undefined;
  readonly whileTurnRuns?: "steer" | "queue";
}): {
  readonly text: string;
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
  readonly progress: ComposerProgress | undefined;
} {
  // Quiet messages are the prompt's description for assistive technology and
  // are never drawn. A refusal, a failure or a fact that stays until it is
  // resolved is a card above the box. What comes and goes by itself (sending,
  // a response streaming) is progress: one quiet line, never a card.
  const quiet: string[] = [];
  const notices: ComposerNoticeItem[] = [];
  if (input.attachment.kind === "unavailable") quiet.push(input.attachment.reason);
  // The image notice is only worth saying when attachments are otherwise
  // available; a provider that takes no attachments at all already said so.
  if (input.attachment.kind === "supported" && input.imageAttachment?.kind === "unavailable") {
    quiet.push(input.imageAttachment.reason);
  }
  if (input.mentionMessage !== undefined) {
    notices.push({ key: "mention", tone: "warning", text: input.mentionMessage });
  }
  if (input.research.kind === "unavailable") {
    notices.push({
      key: "research",
      tone: "warning",
      text: `Research unavailable: ${input.research.reason}`,
    });
  } else if (input.research.kind === "selected") {
    quiet.push(
      `Research uses ${input.research.backend === "searxng" ? "Octant web search" : "provider-native research"}.`,
    );
  }
  if (input.statusMessage !== undefined) {
    notices.push({ key: "status", tone: "warning", text: input.statusMessage });
  }
  if (input.sendError !== undefined) {
    notices.push({ key: "send-error", tone: "danger", text: input.sendError });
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
  } else if (input.sendDisabledReason !== undefined) {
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

/** The text a provider's own `/` row, or an artifact command's, writes into the draft; undefined for any other row. */
function providerCommandText(command: OctantCommand): string | undefined {
  return command.action.kind === "address" &&
    (command.id.startsWith("provider-command:") || command.id.startsWith("artifact-command:"))
    ? command.action.reference
    : undefined;
}

/**
 * How far above its trigger, in the composer's foot row, a popover opens to
 * stand 8px above the composer's top edge. Hung 4px above the trigger, Model
 * options lay over the composer's text line.
 */
export function composerClearance(trigger: HTMLElement | null): number {
  const composer = trigger?.closest(".thread-composer__surface");
  if (trigger === null || composer === null || composer === undefined) return 4;
  const rise = trigger.getBoundingClientRect().top - composer.getBoundingClientRect().top;
  return Math.max(4, Math.round(rise) + 8);
}

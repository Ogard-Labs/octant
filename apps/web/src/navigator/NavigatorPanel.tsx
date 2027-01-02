import { NavigatorAvatar } from "../bots/BotAvatar";
import "../styles/navigator.css";
import type { ThreadMentionClient } from "@octant/client-runtime";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import { NavigatorProposalPrompt, type NavigatorProposalClient } from "./NavigatorProposalPrompt";
import { NavigatorFollowing, type NavigatorFollowingClients } from "./NavigatorFollowing";
import { NavigatorStartContext } from "./navigatorStart";
import {
  NavigatorQuickChat,
  NavigatorQuickConversation,
  type NavigatorQuickChatOptions,
} from "./NavigatorQuickChat";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type {
  NavigatorAssistantModelRef,
  NavigatorAssistantSnapshot,
  SettingsDeepLink,
} from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { PickerGroup } from "@octant/domain";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { FolderlessWorkspacePageThread } from "../folderless/FolderlessWorkspace";
import {
  useFolderlessThreadController,
  type FolderlessThreadReadCursorStore,
} from "../folderless/useFolderlessThreadController";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { Settings, Volume2, X } from "../ui/icons";
import { formatReadAloudSpeed, READ_ALOUD_SPEEDS, VOICE_SYNTHESIS_TARGET } from "@octant/domain";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ReadAloudOriginProvider } from "../voice/ReadAloudContext";
import { useReadAloud } from "../voice/useReadAloud";
import type {
  NavigatorAssistantController,
  NavigatorAssistantState,
} from "./useNavigatorAssistant";

// The thread workspace is the largest thing either Navigator front shows, and
// neither shows it until Navigator has a model and a conversation.
const FolderlessWorkspace = lazy(() =>
  import("../folderless/FolderlessWorkspace").then((module) => ({
    default: module.FolderlessWorkspace,
  })),
);

/**
 * What a window lends Navigator so it can show its conversation as a thread:
 * the Chat client the thread is read and sent through, and the models a person
 * may choose from.
 */
export interface NavigatorConversationClients {
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly readCursorStore: FolderlessThreadReadCursorStore;
  readonly modelGroups: ReadonlyArray<PickerGroup>;
  readonly providerSnapshot?: ProviderRegistrySnapshot;
  /** Lists and answers what Navigator asked to do; absent, no card is shown. */
  readonly proposalClient?: NavigatorProposalClient;
  /**
   * Lets a person hand Navigator a thread with `#` in the composer, under the
   * host's own rule for which threads this window's composer reaches. Only
   * this is lent, not the window's server address: that would also switch on
   * checkpoints and review flows a hosted conversation has no room for.
   */
  readonly threadMentionClient?: ThreadMentionClient;
  /** Reads and answers one-use credential cards in Navigator without exposing the full server URL. */
  readonly credentialRequests?: PairedCredentialRequestsPort;
  /** Follows the threads Navigator's confirmed cards started or messaged; absent, no list is shown. */
  readonly following?: NavigatorFollowingClients;
}

/** What Navigator's conversation is doing, as its face elsewhere shows it. */
export interface NavigatorConversationActivity {
  readonly replying: boolean;
  readonly failed: boolean;
}

export interface NavigatorPanelProps {
  /**
   * Where Navigator is mounted:
   * - `workspace`: full-width primary thread surface in the main workspace.
   * - `dock`: tab inside a thread's side dock, bound to that thread's context.
   * - `default`: Zen or standalone sheet presentation.
   */
  readonly variant?: "default" | "workspace" | "dock";
  /** The menu bar has a separate draft in the same host-owned conversation. */
  readonly quickChat?: NavigatorQuickChatOptions;
  /** The shared Navigator reader. Both fronts are handed the same controller. */
  readonly controller: NavigatorAssistantController;
  /**
   * Absent on a surface that cannot show a text thread, which then says so
   * rather than presenting an empty conversation.
   */
  readonly conversation?: NavigatorConversationClients;
  /**
   * True while a surface is still doing its own part of opening, such as Zen
   * binding the conversation to its space. A turn sent before that would run
   * without what the surface adds, so the composer waits for it.
   */
  readonly opening?: boolean;
  /**
   * Opening this surface is asking to type to Navigator even though focus is
   * elsewhere in the window, as it is on the rail icon that opened the side
   * panel. Without it a conversation leaves focus that has moved elsewhere
   * (a Zen card being typed in) alone.
   */
  readonly takeFocus?: boolean;
  /**
   * Saves the model Navigator runs on. Absent on a surface that cannot write
   * settings; it offers the Settings link instead.
   */
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  /** Deep-links into Settings. Navigator proposes the fix; the user applies it. */
  readonly onOpenSettings: (target: SettingsDeepLink) => void;
  readonly onClose?: () => void;
  /**
   * Called when a turn of the conversation stops running, so a surface whose
   * own state the turn's tools may have changed can read it again.
   */
  readonly onTurnSettled?: () => void;
  /**
   * Told whether a reply is on its way and whether the newest one failed, so a
   * face for Navigator elsewhere in the window (its rail icon) can say so.
   * `undefined` when the conversation leaves the screen and is no longer
   * followed, which says nothing about whether a reply arrived.
   */
  readonly onActivity?: (activity: NavigatorConversationActivity | undefined) => void;
  /**
   * The thread the window is showing, which the composer offers as a chip
   * its next message carries unless the person removes it. Absent where the
   * window shows no thread, and in Zen.
   */
  readonly pageThread?: FolderlessWorkspacePageThread;
  /**
   * Surface-specific content rendered above the conversation, such as Zen's
   * tool-capability notice. It is passed in rather than known here so the
   * panel stays the shared conversation, not a switch over which front is
   * showing it.
   */
  readonly children?: ReactNode;
}

/**
 * The Navigator surface.
 *
 * Navigator is host-owned: readiness, the bound conversation, and the model it
 * runs on all come from the host's snapshot. The conversation itself is shown
 * with the same workspace every text thread uses, so a reply streams, renders
 * as markdown, shows its tool activity and can be stopped.
 *
 * The panel has no mutation authority. It opens the host's conversation, and
 * every turn is an ordinary folderless turn on that thread.
 */
export function NavigatorPanel(props: NavigatorPanelProps) {
  const navigator = props.controller;
  const state = navigator.state;
  const readAloud = useReadAloud({
    sourceId: "navigator",
    originLabel: "Navigator",
  });
  const [readAloudOn, setReadAloudOn] = useState(false);
  const [readAloudNotice, setReadAloudNotice] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (readAloud.voice !== "unavailable") setReadAloudNotice(undefined);
    else if (readAloudOn) {
      setReadAloudOn(false);
      if (readAloud.active) readAloud.stop();
      setReadAloudNotice(
        readAloud.unavailableReason ??
          "The saved voice is unavailable. Choose another voice in Settings › Voice, images & video.",
      );
    }
  }, [readAloud, readAloudOn]);
  // The reply on screen when read-aloud was switched on is not read: the
  // person has already seen it. Only replies that arrive afterwards speak.
  // `null` is the distinct baseline for "switched on with nothing on screen",
  // so the first reply of an empty transcript is still read.
  const lastHeardReply = useRef<string | null | undefined>(undefined);
  const latestReply = state.kind === "ready" ? latestAssistantReply(state.snapshot) : undefined;
  useEffect(() => {
    if (!readAloudOn || latestReply === undefined) return;
    if (lastHeardReply.current === undefined) {
      lastHeardReply.current = latestReply.key;
      return;
    }
    if (lastHeardReply.current === latestReply.key) return;
    lastHeardReply.current = latestReply.key;
    void readAloud.speak(latestReply.text);
  }, [latestReply, readAloud, readAloudOn]);

  // Showing the panel is the explicit act that opens the conversation. It is
  // repeated when the configured model changes under an open panel, because
  // opening is what puts the thread on that model.
  const configured = state.kind === "ready" ? state.snapshot.defaultProvider : null;
  const configuredKey =
    configured === null
      ? undefined
      : `${String(configured.providerInstanceId)}/${String(configured.modelId)}`;
  // Opened once per configured model, not again whenever the controller is
  // rebuilt, so the open below can finish.
  const openNow = useRef(navigator.open);
  openNow.current = navigator.open;
  // The model this panel last finished opening the conversation on. A
  // conversation the host already holds may still be on the model it had
  // before, so its composer waits for this open: a turn sent sooner would run
  // on the old model under a head naming the new one.
  const [openedFor, setOpenedFor] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (configuredKey === undefined) {
      setOpenedFor(undefined);
      return;
    }
    let current = true;
    void openNow.current().then(() => {
      if (current) setOpenedFor(configuredKey);
    });
    return () => {
      current = false;
    };
  }, [configuredKey]);

  const refresh = navigator.refresh;
  const onTurnSettled = props.onTurnSettled;
  const turnSettled = useRef(() => {});
  turnSettled.current = () => {
    // The host's own reading of the conversation is what read-aloud speaks.
    void refresh();
    onTurnSettled?.();
  };

  // The start gives way to the conversation as soon as it has a turn, which the
  // conversation knows before the host's own reading of it is fetched again.
  const [begun, setBegun] = useState(false);
  const conversation = props.conversation;
  // The head says who is answering and whether it is: the name, the model the
  // host has it on, and a word while a reply is on its way.
  const [replying, setReplying] = useState(false);
  const onActivity = props.onActivity;
  const activityChanged = useRef(onActivity);
  activityChanged.current = onActivity;
  const reportActivity = useCallback((activity: NavigatorConversationActivity | undefined) => {
    setReplying(activity?.replying === true);
    activityChanged.current?.(activity);
  }, []);
  const model =
    configured === null
      ? undefined
      : (modelName(conversation?.modelGroups ?? [], configured) ?? String(configured.modelId));
  const detail = state.kind === "ready" ? model : describe(state);
  const answering = state.kind === "ready" && replying;
  const variant = props.variant ?? "default";
  const start =
    variant === "workspace" &&
    !begun &&
    (state.kind !== "ready" || state.snapshot.transcript.length === 0);
  const chooseModel = props.onChooseModel;
  const canChooseHere =
    chooseModel !== undefined && conversation !== undefined && conversation.modelGroups.length > 0;

  // Each view waits for its own open. The shared busy flag can belong to
  // another view opening the same model while this one is awaiting a send.
  const conversationView =
    state.kind !== "ready" ? null : conversation === undefined ? (
      <p className="navigator-panel__notice" role="status">
        This window cannot show Navigator's conversation.
      </p>
    ) : props.opening === true ||
      state.snapshot.threadId === null ||
      openedFor !== configuredKey ? (
      <p className="navigator-panel__notice" role="status">
        Opening Navigator…
      </p>
    ) : (
      <NavigatorConversation
        clients={conversation}
        quickChat={props.quickChat}
        narrow={variant !== "workspace"}
        onActivity={reportActivity}
        onBegun={setBegun}
        takeFocus={props.takeFocus === true}
        onTurnSettled={turnSettled}
        {...(props.pageThread === undefined ? {} : { pageThread: props.pageThread })}
        threadId={state.snapshot.threadId}
      />
    );

  const avatar = (
    <OctantButton
      aria-label="Change Navigator avatar"
      className="navigator-panel__face"
      onClick={() => props.onOpenSettings({ section: "navigator", setting: "navigator-avatar" })}
      title="Change Navigator avatar"
      type="button"
      variant="bare"
    >
      <NavigatorAvatar />
    </OctantButton>
  );
  if (props.quickChat !== undefined) {
    return (
      <NavigatorQuickChat
        avatar={avatar}
        model={model}
        replying={answering}
        onExpand={props.quickChat.onExpand}
        onClose={props.onClose}
        onOpenSettings={() =>
          props.onOpenSettings(
            navigatorSettingsTarget(
              state.kind === "unconfigured" ? state.settingsTarget : undefined,
            ),
          )
        }
        state={state}
      >
        {conversationView}
      </NavigatorQuickChat>
    );
  }

  // The dock tile already wraps this view in <section aria-label="Navigator">,
  // so the dock variant renders a plain container to avoid nested duplicate
  // region landmarks.
  const Container = variant === "dock" ? "div" : "section";
  return (
    <Container
      {...(variant === "dock" ? {} : { "aria-label": "Navigator" })}
      className={[
        "navigator-panel",
        ...(variant === "default" ? [] : [`navigator-panel--${variant}`]),
        ...(start ? ["navigator-panel--start"] : []),
      ].join(" ")}
    >
      {/* In the dock the tab already says "Navigator": a head that would hold
          only that name again, with no model and no control, is left out. */}
      {variant === "dock" &&
      state.kind !== "ready" &&
      detail === undefined &&
      props.onClose === undefined ? null : (
        <header className="navigator-panel__header">
          <div className="navigator-panel__identity">
            {variant === "dock" ? null : avatar}
            <div className="navigator-panel__about">
              <h2 className={variant === "dock" ? "visually-hidden" : undefined}>Navigator</h2>
              {detail === undefined && !answering ? null : (
                <p role="status">
                  {/* Two parts, because the panel's head is one row: the model gives
                    way there and the word for a reply does not. */}
                  {detail === undefined ? null : (
                    <span className="navigator-panel__detail" title={detail}>
                      {detail}
                    </span>
                  )}
                  {answering ? (
                    <span className="navigator-panel__answering">
                      {detail === undefined ? "Replying…" : " · Replying…"}
                    </span>
                  ) : null}
                </p>
              )}
            </div>
          </div>
          <div className="navigator-panel__header-actions">
            {state.kind === "ready" && readAloud.voice !== "none" ? (
              <OctantIconButton
                aria-pressed={readAloudOn}
                className="window-no-drag"
                label={
                  readAloud.voice === "provider"
                    ? "Read replies aloud"
                    : readAloud.voice === "unavailable"
                      ? "Read replies aloud (saved voice unavailable)"
                      : "Read replies aloud (system voice)"
                }
                onClick={() => {
                  if (readAloud.voice === "unavailable") {
                    setReadAloudOn(false);
                    readAloud.stop();
                    setReadAloudNotice(
                      readAloud.unavailableReason ??
                        "The saved voice is unavailable. Choose another voice in Settings › Voice, images & video.",
                    );
                    return;
                  }
                  setReadAloudNotice(undefined);
                  const next = !readAloudOn;
                  setReadAloudOn(next);
                  lastHeardReply.current = latestReply?.key ?? null;
                  if (!next && readAloud.active) readAloud.stop();
                }}
                type="button"
              >
                <Volume2 aria-hidden="true" size={16} />
              </OctantIconButton>
            ) : null}
            {state.kind === "ready" ? (
              <OctantIconButton
                className="window-no-drag"
                label="Change model"
                onClick={() =>
                  props.onOpenSettings(navigatorSettingsTarget(state.snapshot.settingsTarget))
                }
                type="button"
              >
                <Settings aria-hidden="true" size={16} />
              </OctantIconButton>
            ) : null}
            {props.onClose === undefined || start ? null : (
              <OctantIconButton
                className="window-no-drag"
                label="Close"
                onClick={props.onClose}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </OctantIconButton>
            )}
          </div>
        </header>
      )}

      {/* Reading is switched on in the header; this row exists only while a
          reply is being spoken or a voice refused, so it costs the
          conversation no room otherwise. */}
      {state.kind === "ready" &&
      (readAloud.active || readAloud.error !== undefined || readAloudNotice !== undefined) ? (
        <div className="navigator-panel__read-aloud">
          {readAloud.active ? (
            <>
              <span role="status">
                {readAloud.loading
                  ? "Loading voice…"
                  : readAloud.paused
                    ? "Paused"
                    : "Reading the reply aloud…"}
                {readAloud.notice === undefined ? "" : ` ${readAloud.notice}`}
              </span>
              <div className="navigator-panel__read-aloud-controls">
                {readAloud.paused ? (
                  <OctantButton onClick={readAloud.resume} size="sm" type="button" variant="ghost">
                    Resume
                  </OctantButton>
                ) : (
                  <OctantButton onClick={readAloud.pause} size="sm" type="button" variant="ghost">
                    Pause
                  </OctantButton>
                )}
                <OctantSelectField
                  aria-label="Reading speed"
                  className="window-no-drag"
                  onValueChange={(value) => {
                    const parsed = Number(value);
                    if (Number.isFinite(parsed)) readAloud.setSpeed(parsed);
                  }}
                  options={READ_ALOUD_SPEEDS.map((speed) => ({
                    id: String(speed),
                    label: formatReadAloudSpeed(speed),
                  }))}
                  value={String(readAloud.speed)}
                />
                <OctantButton
                  aria-pressed={readAloud.mode === "brief"}
                  onClick={() => readAloud.setMode(readAloud.mode === "brief" ? "full" : "brief")}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {readAloud.mode === "brief" ? "Read full reply" : "Short version"}
                </OctantButton>
                <OctantButton onClick={readAloud.stop} size="sm" type="button" variant="ghost">
                  Stop reading
                </OctantButton>
              </div>
            </>
          ) : null}
          {readAloudNotice !== undefined || readAloud.error !== undefined ? (
            <OctantAlert
              {...(readAloud.voice === "unavailable"
                ? {
                    action: (
                      <OctantButton
                        onClick={() =>
                          props.onOpenSettings(readAloud.settingsTarget ?? VOICE_SYNTHESIS_TARGET)
                        }
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Change voice
                      </OctantButton>
                    ),
                  }
                : {})}
              tone="warning"
            >
              {readAloudNotice ?? readAloud.error}
            </OctantAlert>
          ) : null}
        </div>
      ) : null}

      <NavigatorStartContext value={start}>{props.children}</NavigatorStartContext>

      {state.kind === "unsupported" ? (
        <p className="navigator-panel__notice" role="status">
          Navigator is not available on this computer.
        </p>
      ) : null}

      {state.kind === "loading" ? (
        <p className="navigator-panel__notice" role="status">
          Loading Navigator…
        </p>
      ) : null}

      {state.kind === "unconfigured" ? (
        // One line in the conversation's own column, under whatever is waiting.
        <div className="navigator-panel__setup">
          <p role="status">
            <strong>Choose a model for Navigator</strong>
          </p>
          {canChooseHere ? (
            <ComposerModelPicker
              ariaLabel="Navigator default model"
              groups={conversation.modelGroups}
              menuSide="bottom"
              onSelect={(selection) =>
                chooseModel({
                  providerInstanceId: selection.providerInstanceId,
                  modelId: selection.modelId,
                })
              }
              rememberChoice={false}
              unselectedLabel="Choose model"
            />
          ) : (
            <OctantButton
              onClick={() => props.onOpenSettings(navigatorSettingsTarget(state.settingsTarget))}
              size="sm"
              type="button"
              variant="secondary"
            >
              Open Navigator settings
            </OctantButton>
          )}
        </div>
      ) : null}

      {state.kind === "unavailable" ? (
        <OctantAlert className="navigator-panel__notice" tone="warning">
          <strong>Navigator is unavailable</strong>
          <p>{state.reason}</p>
          <OctantButton onClick={() => void navigator.refresh()} type="button" variant="secondary">
            Try again
          </OctantButton>
          {state.settingsTarget === undefined ? null : (
            <OctantButton
              onClick={() => props.onOpenSettings(navigatorSettingsTarget(state.settingsTarget))}
              type="button"
              variant="secondary"
            >
              Open Navigator settings
            </OctantButton>
          )}
        </OctantAlert>
      ) : null}

      {conversationView}
    </Container>
  );
}

/**
 * Navigator's conversation, live, in the workspace every text thread uses.
 *
 * The controller is built from the host's bound thread id, so this streams the
 * one Navigator conversation whatever the window behind it has open.
 */
function NavigatorConversation(props: {
  readonly quickChat: NavigatorQuickChatOptions | undefined;
  readonly clients: NavigatorConversationClients;
  readonly narrow: boolean;
  readonly onActivity: (activity: NavigatorConversationActivity | undefined) => void;
  /** Told whether the conversation holds a turn. */
  readonly onBegun: (begun: boolean) => void;
  readonly takeFocus: boolean;
  readonly onTurnSettled: { readonly current: () => void };
  readonly pageThread?: FolderlessWorkspacePageThread;
  readonly threadId: ThreadId;
}) {
  const controller = useFolderlessThreadController({
    // The App-level controller already refreshes navigation; this one only
    // follows its own thread.
    navigationRefreshMs: 0,
    activeThreadId: props.threadId,
    client: props.clients.folderlessThreadClient,
    readCursorStore: props.clients.readCursorStore,
  });
  const view = controller.activeView;

  const running = view !== undefined && hasRunningAttempt(view);
  const failed = view !== undefined && newestReplyFailed(view);
  const wasRunning = useRef(false);
  const settled = props.onTurnSettled;
  const onActivity = props.onActivity;
  useEffect(() => {
    if (wasRunning.current && !running) settled.current();
    wasRunning.current = running;
    onActivity({ replying: running, failed });
  }, [failed, onActivity, running, settled]);
  const begun = view !== undefined && view.turns.length > 0;
  const onBegun = props.onBegun;
  useEffect(() => onBegun(begun), [begun, onBegun]);
  // A conversation that leaves the screen is not replying on it.
  useEffect(() => () => onActivity(undefined), [onActivity]);

  // The composer names the model the thread is on and offers no other. The
  // host puts the thread on the configured model each time Navigator opens, so
  // a model picked here would be undone the next time; the model is changed
  // where it is saved.
  const providerInstanceId = view?.thread.providerInstanceId;
  const modelId = view?.thread.modelId;
  const modelGroups = props.clients.modelGroups;
  const ownModelGroups = useMemo(
    () =>
      providerInstanceId === undefined || modelId === undefined
        ? []
        : onlyModel(modelGroups, { providerInstanceId, modelId }),
    [modelGroups, modelId, providerInstanceId],
  );

  // Opening Navigator is asking to type to it, so the caret lands in the
  // composer once the conversation is on screen. Focus that has already moved
  // to another part of the window (a Zen card being typed in) is left alone.
  const frame = useRef<HTMLDivElement>(null);
  const loaded = view !== undefined;

  if (props.quickChat !== undefined) {
    return (
      <NavigatorQuickConversation
        chat={props.quickChat}
        controller={controller}
        running={running}
        failed={failed}
      />
    );
  }

  if (controller.status === "disconnected" && view === undefined) {
    return (
      <div className="navigator-panel__notice">
        <OctantAlert tone="warning">
          {controller.errorMessage ?? "Navigator's conversation could not be reached."}
        </OctantAlert>
        <OctantButton onClick={controller.retry} size="sm" type="button" variant="secondary">
          Try again
        </OctantButton>
      </div>
    );
  }
  return (
    <div className="navigator-panel__conversation" ref={frame}>
      <ReadAloudOriginProvider origin={{ label: "Navigator" }}>
        <Suspense
          fallback={
            <p className="navigator-panel__notice" role="status">
              Opening Navigator…
            </p>
          }
        >
          <FolderlessWorkspace
            controller={controller}
            hostPrompt={({ turnActive, className }) => (
              <>
                <NavigatorFollowing
                  className={className}
                  following={props.clients.following}
                  // The report is the person's press with fixed words: it is
                  // not marked as typed, and leaves their unsent draft alone.
                  onReport={(prompt) =>
                    controller.sendTurn(prompt, [], [], [], [], [], undefined, {
                      composerDraft: "keep",
                    })
                  }
                  turnActive={turnActive}
                />
                <NavigatorProposalPrompt
                  className={className}
                  client={props.clients.proposalClient}
                  threadId={String(props.threadId)}
                  turnActive={turnActive}
                />
              </>
            )}
            {...(props.narrow ? { narrow: true } : {})}
            providerGroups={ownModelGroups}
            {...(props.clients.threadMentionClient === undefined
              ? {}
              : { threadMentionClient: props.clients.threadMentionClient })}
            {...(props.clients.credentialRequests === undefined
              ? {}
              : { pairedCredentialRequests: props.clients.credentialRequests })}
            {...(props.pageThread === undefined ? {} : { pageThread: props.pageThread })}
            {...(props.clients.providerSnapshot === undefined
              ? {}
              : { providerSnapshot: props.clients.providerSnapshot })}
          />
          <ComposerFocus frame={frame} loaded={loaded} takeFocus={props.takeFocus} />
        </Suspense>
      </ReadAloudOriginProvider>
    </div>
  );
}

/**
 * Rendered after the workspace inside its Suspense boundary, so its effect
 * runs only once the lazily loaded composer is in the document.
 */
function ComposerFocus(props: {
  readonly frame: { readonly current: HTMLDivElement | null };
  readonly loaded: boolean;
  readonly takeFocus: boolean;
}) {
  const frame = props.frame;
  const loaded = props.loaded;
  const takeFocus = props.takeFocus;
  useEffect(() => {
    if (!loaded) return;
    const panel = frame.current?.closest(".navigator-panel");
    const focused = document.activeElement;
    const elsewhere = focused !== null && focused !== document.body && !panel?.contains(focused);
    if (elsewhere && !takeFocus) return;
    frame.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
  }, [frame, loaded, takeFocus]);
  return null;
}

/** Whether a reply is queued or arriving on any turn of the conversation. */
function hasRunningAttempt(view: FolderlessThreadView): boolean {
  return view.turns.some((turn) =>
    turn.attempts.some(
      (attempt) => attempt.outcome === "queued" || attempt.outcome === "streaming",
    ),
  );
}

/** Whether the newest attempt of the newest turn ended in a failure. */
function newestReplyFailed(view: FolderlessThreadView): boolean {
  const attempts = view.turns.at(-1)?.attempts;
  return attempts?.at(-1)?.outcome === "failed";
}

/** The name a model goes by in the picker, when the window lists it. */
function modelName(
  groups: ReadonlyArray<PickerGroup>,
  model: NavigatorAssistantModelRef,
): string | undefined {
  for (const group of groups) {
    if (String(group.instance.id) !== String(model.providerInstanceId)) continue;
    for (const section of group.sections) {
      const found = section.models.find(
        (picker) => String(picker.model.id) === String(model.modelId),
      );
      if (found !== undefined) return found.model.displayName;
    }
  }
  return undefined;
}

/** The picker groups narrowed to one model, keeping its provider's group. */
function onlyModel(
  groups: ReadonlyArray<PickerGroup>,
  model: NavigatorAssistantModelRef,
): ReadonlyArray<PickerGroup> {
  return groups.flatMap((group) => {
    if (String(group.instance.id) !== String(model.providerInstanceId)) return [];
    const sections = group.sections
      .map((section) => ({
        ...section,
        models: section.models.filter(
          (picker) => String(picker.model.id) === String(model.modelId),
        ),
      }))
      .filter((section) => section.models.length > 0);
    return [{ ...group, sections }];
  });
}

function describe(state: NavigatorAssistantState): string | undefined {
  switch (state.kind) {
    case "loading":
      return "Reading Navigator readiness…";
    case "unsupported":
      return "Not available on this computer";
    case "unavailable":
      return "Unavailable";
    case "unconfigured":
    case "ready":
      // The notice below says a model is needed; once there is one, the head
      // names it.
      return undefined;
  }
}

/** The newest assistant turn, keyed so a re-read of the same transcript is not a new reply. */
function latestAssistantReply(
  snapshot: NavigatorAssistantSnapshot,
): { readonly key: string; readonly text: string } | undefined {
  for (let index = snapshot.transcript.length - 1; index >= 0; index -= 1) {
    const message = snapshot.transcript[index];
    if (message?.role === "assistant") {
      return { key: `${message.createdAt}:${index}`, text: message.text };
    }
  }
  return undefined;
}

/** The host names the destination; an absent one still lands on the section. */
function navigatorSettingsTarget(target: SettingsDeepLink | undefined): SettingsDeepLink {
  return target ?? ({ section: "navigator" } as SettingsDeepLink);
}

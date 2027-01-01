import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import {
  answerConnectorAppCalls,
  connectorAppDisplayContext,
  connectorAppLoadFailure,
  relayConnectorAppCalls,
  type ConnectorAppCall,
  type ConnectorAppLoadFailure,
  type ConnectorAppToolCall,
} from "@octant/client-runtime/connector-app-calls";
import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  type ConnectorAppHostAsk,
  type ConnectorAppHostOutcome,
  type ConnectorAppPermission,
  type ConnectorAppRunOutcome,
  type ConnectorAppSavedFile,
  type ConnectorAppToolCallOutcome,
} from "@octant/contracts/connector-apps";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { watchWorkspaceTheme, workspaceScheme } from "../canvas/blocks/designDocument";
import {
  prepareDesktopSurface,
  readDesignBridgeMessage,
  readDesignBridgePayload,
  RUNNING_DESIGN_MAX_ERRORS,
  RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND,
  runsInDesktopApp,
  type DesignBridgeMessage,
} from "../canvas/blocks/designRunningFrame";
import { DesktopPrototypeSurface } from "../canvas/blocks/DesktopPrototypeSurface";
import { getInjectedHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { Maximize2, Minimize2, Play, Stop } from "../ui/icons";

/**
 * The turn whose tool calls' apps a surface draws, and the host it reaches
 * them through. Only facts: the view builds each request when it is shown,
 * so the request code loads with the view and not with the transcript.
 */
export interface ConnectorAppTurn {
  /** Absent where the window has no Canvas client; the app is then unavailable. */
  readonly client:
    | Pick<CanvasClient, "runConnectorApp" | "callConnectorAppTool" | "askConnectorApp">
    | undefined;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** A folderless attempt id, a folder turn's request id, or a Code operation id. */
  readonly turnId: string;
}
import "./connector-app.css";

type KeptApp = Extract<ConnectorAppRunOutcome, { readonly kind: "ready" }>;

type AppState =
  | { readonly kind: "asking" }
  | { readonly kind: "retrying" }
  | ConnectorAppLoadFailure
  /** Waiting for Run: in Strict, after Stop, or after the frame was stopped. */
  | { readonly kind: "waiting"; readonly app: KeptApp; readonly note?: string }
  | { readonly kind: "starting"; readonly app: KeptApp }
  | { readonly kind: "running"; readonly app: KeptApp; readonly page: string };

/**
 * The frame repeats the page policy's sandbox. Forms are allowed because an
 * app is a form-driven page; same-origin never is, so the page's origin stays
 * opaque and it cannot reach Octant's page, storage or cookies.
 */
export const CONNECTOR_APP_SANDBOX = "allow-scripts allow-forms";

/** A page that has not said its height yet is drawn this tall. */
const UNSIZED_APP_HEIGHT = 240;
/**
 * On the desktop the page is laid out at the width of the row it is drawn
 * in, measured once it is on screen, and never wider than the prototype
 * host draws a page.
 */
const UNMEASURED_APP_WIDTH = 640;
const MAX_APP_WIDTH = 1920;

const PERMISSION_POLICY_FEATURES: Readonly<Record<ConnectorAppPermission, string>> = {
  camera: "camera",
  microphone: "microphone",
  geolocation: "geolocation",
  clipboardWrite: "clipboard-write",
};

/**
 * The frame's `allow` list: exactly the features the app declared, so a page
 * that asked for none is granted none. Undefined when it declared none.
 */
export function connectorAppAllow(
  permissions: ReadonlyArray<ConnectorAppPermission>,
): string | undefined {
  const features = [...new Set(permissions.map((name) => PERMISSION_POLICY_FEATURES[name]))];
  return features.length === 0 ? undefined : features.join("; ");
}

const LEFT_OUT_WORDS = {
  input: "The call's input was too large to keep, so the app does not have it.",
  result: "The call's result was too large to keep, so the app does not have it.",
  both: "The call's input and result were too large to keep, so the app has neither.",
} as const;

function leftOutNote(leftOut: KeptApp["leftOut"]): string | undefined {
  const input = leftOut.includes("input");
  const result = leftOut.includes("result");
  if (input && result) return LEFT_OUT_WORDS.both;
  if (input) return LEFT_OUT_WORDS.input;
  if (result) return LEFT_OUT_WORDS.result;
  return undefined;
}

/**
 * Asks the host for the app one call kept: its row facts, and with `run` a
 * one-load ticket for its page. Keep a disconnect distinct from a refusal.
 * The desktop app says it is the desktop, and
 * draws the page in the prototype host, never in a frame of its own renderer
 * (a page policy does not cover WebRTC or the app's resolver).
 */
async function askForApp(
  turn: ConnectorAppTurn,
  toolCallId: string,
  run: boolean,
): Promise<KeptApp | ConnectorAppLoadFailure> {
  const runConnectorApp = turn.client?.runConnectorApp;
  if (runConnectorApp === undefined) {
    return { kind: "unavailable", reason: "This computer does not serve connector apps." };
  }
  try {
    return await runConnectorApp.call(turn.client, {
      mode: turn.mode,
      threadId: turn.threadId,
      turnId: turn.turnId,
      toolCallId,
      run,
      platform: runsInDesktopApp() ? "desktop" : "web",
      ...(run ? { scheme: workspaceScheme(document) } : {}),
    });
  } catch (error) {
    return connectorAppLoadFailure(error);
  }
}

/**
 * Asks the host for a tool call the app's page made, under the call that kept
 * the app. The host checks and asks; a host that cannot be reached or does not
 * take app calls is a refusal, never a throw.
 */
async function askForAppCall(
  turn: ConnectorAppTurn,
  toolCallId: string,
  call: ConnectorAppToolCall,
  signal: AbortSignal,
): Promise<ConnectorAppToolCallOutcome> {
  const callConnectorAppTool = turn.client?.callConnectorAppTool;
  if (callConnectorAppTool === undefined) return { kind: "refused", reason: "app-unavailable" };
  try {
    return await callConnectorAppTool.call(
      turn.client,
      {
        mode: turn.mode,
        threadId: turn.threadId,
        turnId: turn.turnId,
        toolCallId,
        name: call.name,
        inputJson: call.inputJson,
      },
      signal,
    );
  } catch {
    return { kind: "refused", reason: "failed" };
  }
}

/** Asks the host for one of the app's other requests; an unreachable host is a refusal. */
async function askForAppRequest(
  turn: ConnectorAppTurn,
  toolCallId: string,
  request: ConnectorAppHostAsk,
  signal: AbortSignal,
): Promise<ConnectorAppHostOutcome> {
  const askConnectorApp = turn.client?.askConnectorApp;
  if (askConnectorApp === undefined) return { kind: "refused", reason: "app-unavailable" };
  try {
    return await askConnectorApp.call(
      turn.client,
      { mode: turn.mode, threadId: turn.threadId, turnId: turn.turnId, toolCallId, request },
      signal,
    );
  } catch {
    return { kind: "refused", reason: "failed" };
  }
}

/** How long after a click in the app it may open a link or go full screen. */
const CLICK_CURRENT_MS = 5_000;

/**
 * Whether the person just clicked in the app. A link spends the click; the
 * browser's own `window.open` already uses up its activation.
 */
type ClickedInApp = (use?: { readonly spend: boolean }) => boolean;

/** The app that holds full screen; only one at a time. */
let fullScreenApp: object | undefined;

/** Any card that asks the person is showing; full screen would cover it. */
function approvalWaits(): boolean {
  return document.querySelector(".ask-card") !== null;
}

/** Saves each file the person allowed through the browser's or the desktop app's own download. */
async function saveFiles(files: ReadonlyArray<ConnectorAppSavedFile>): Promise<boolean> {
  for (const file of files) {
    const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.rel = "noopener";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return true;
}

/**
 * The page's tool calls while it runs, each answered into the page with
 * `post`. Stopping the page or closing the view withdraws every call still
 * waiting, and with it the ask.
 */
function useAppCalls(
  ask: (call: ConnectorAppCall, signal: AbortSignal) => Promise<ConnectorAppToolCallOutcome>,
  post: (id: number, payload: string) => void,
) {
  const relay = useRef<ReturnType<typeof relayConnectorAppCalls> | undefined>(undefined);
  const latestPost = useRef(post);
  latestPost.current = post;
  useEffect(() => {
    const relayed = relayConnectorAppCalls({
      ask,
      post: (id, payload) => latestPost.current(id, payload),
    });
    relay.current = relayed;
    return () => relayed.close();
  }, [ask]);
  return useCallback((data: unknown) => relay.current?.take(data) === true, []);
}

/**
 * The interactive app a connector's tool named, drawn under its call. The host
 * serves the page under its own policy with the bridge and the app adapter
 * already in it, so this view only asks for the page, frames it, and listens
 * for its size. It runs on open unless Strict holds it for Run. Stop sits in
 * Octant's chrome, outside the frame, which the page cannot reach or draw over.
 * The page is never passed through the Canvas HTML importer: an app page is its
 * own page kind.
 */
export default function ConnectorAppView(props: {
  readonly turn: ConnectorAppTurn;
  readonly toolCallId: string;
}) {
  const [state, setState] = useState<AppState>({ kind: "asking" });
  // Only the newest request may set the state: a Stop or a second Run makes
  // an answer still in flight stale.
  const generation = useRef(0);
  // The turn is rebuilt by its surface on every render; the app is asked for
  // once per call, so the latest turn is read when a request is made.
  const turn = useRef(props.turn);
  turn.current = props.turn;
  const { toolCallId } = props;

  const start = useCallback(
    async (app: KeptApp, source: "open" | "run" = "run") => {
      generation.current += 1;
      const mine = generation.current;
      setState({ kind: "starting", app });
      // On the desktop the page is asked for only once the prototype host
      // that routes exactly its declared hosts (none in Strict) is ready.
      const desktop = runsInDesktopApp();
      if (desktop) {
        const prepared = await prepareAppSurface(app.hosts);
        if (mine !== generation.current) return;
        if (prepared !== undefined) {
          setState({ kind: "waiting", app, note: prepared });
          return;
        }
      }
      const outcome = await askForApp(turn.current, toolCallId, true);
      if (mine !== generation.current) return;
      if (outcome.kind !== "ready") {
        setState(outcome);
        return;
      }
      // Strict can change between the row read and the ticket.
      if (source === "open" && outcome.strict) {
        setState({ kind: "waiting", app: outcome });
        return;
      }
      if (outcome.page === undefined) {
        setState({
          kind: "waiting",
          app: outcome,
          note: "This computer did not offer the app's page.",
        });
        return;
      }
      // The hosts changed between the two answers: the page runs where its
      // own answer says.
      if (desktop && outcome.hosts.join(",") !== app.hosts.join(",")) {
        const prepared = await prepareAppSurface(outcome.hosts);
        if (mine !== generation.current) return;
        if (prepared !== undefined) {
          setState({ kind: "waiting", app: outcome, note: prepared });
          return;
        }
      }
      setState({ kind: "running", app: outcome, page: outcome.page });
    },
    [toolCallId],
  );

  // Retry always reads the saved call again. It never repeats the tool call
  // or treats an earlier Run as permission to start a new page in Strict.
  const open = useCallback(
    async (retry = false) => {
      generation.current += 1;
      const mine = generation.current;
      setState((current) =>
        current.kind === "asking" ? current : { kind: retry ? "retrying" : "asking" },
      );
      const outcome = await askForApp(turn.current, toolCallId, false);
      if (mine !== generation.current) return;
      if (outcome.kind !== "ready") {
        setState(outcome);
      } else if (outcome.strict) {
        setState({ kind: "waiting", app: outcome });
      } else {
        void start(outcome, "open");
      }
    },
    [start, toolCallId],
  );

  useEffect(() => {
    void open();
    return () => {
      generation.current += 1;
    };
  }, [open, props.turn.mode, props.turn.threadId, props.turn.turnId]);

  // The surface the page runs on says whether a click in the app is current.
  const clicked = useRef<ClickedInApp>(() => false);
  const [fullScreen, setFullScreen] = useState(false);
  const fullScreenNow = useRef(false);
  fullScreenNow.current = fullScreen;
  const owner = useRef({});
  const section = useRef<HTMLElement | null>(null);
  const [displayNotice, setDisplayNotice] = useState<string>();
  const enterFullScreen = useCallback((fromToolbar: boolean) => {
    if (approvalWaits()) {
      if (fromToolbar) setDisplayNotice("Answer the pending request before entering full screen.");
      return false;
    }
    if (fullScreenApp !== undefined && fullScreenApp !== owner.current) {
      if (fromToolbar) setDisplayNotice("Exit the other app’s full screen first.");
      return false;
    }
    fullScreenApp = owner.current;
    setDisplayNotice(undefined);
    setFullScreen(true);
    return true;
  }, []);
  const leaveFullScreen = useCallback(() => {
    if (fullScreenApp === owner.current) fullScreenApp = undefined;
    setDisplayNotice(undefined);
    setFullScreen(false);
  }, []);
  useEffect(() => leaveFullScreen, [leaveFullScreen]);
  // Escape, focus leaving the app, or any card that asks returns it inline.
  useEffect(() => {
    if (!fullScreen) return;
    const outside = () => {
      const active = document.activeElement;
      if (active === null || section.current?.contains(active) !== true) leaveFullScreen();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") leaveFullScreen();
    };
    const observer = new MutationObserver(() => {
      if (approvalWaits()) leaveFullScreen();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("focus", outside);
    document.addEventListener("focusin", outside);
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focus", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [fullScreen, leaveFullScreen]);

  const askCall = useMemo(
    () =>
      answerConnectorAppCalls({
        tool: (call, signal) => askForAppCall(turn.current, toolCallId, call, signal),
        host: (request, signal) => askForAppRequest(turn.current, toolCallId, request, signal),
        openLink: (url) => {
          if (!clicked.current({ spend: true })) return false;
          if (runsInDesktopApp()) {
            const open = getInjectedHostBridge()?.openBrowserExternal;
            if (open === undefined) return false;
            void open(url).catch(() => undefined);
          } else {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          return true;
        },
        displayMode: (mode) => {
          if (mode === "inline") {
            leaveFullScreen();
            return "inline";
          }
          if (fullScreenNow.current) return "fullscreen";
          if (mode !== "fullscreen" || !clicked.current()) return "inline";
          return enterFullScreen(false) ? "fullscreen" : "inline";
        },
        save: saveFiles,
      }),
    [toolCallId, enterFullScreen, leaveFullScreen],
  );

  const stopButton = useRef<HTMLButtonElement | null>(null);
  const stop = useCallback(
    (note?: string) => {
      generation.current += 1;
      leaveFullScreen();
      setState((current) =>
        current.kind === "running" || current.kind === "starting"
          ? { kind: "waiting", app: current.app, ...(note === undefined ? {} : { note }) }
          : current,
      );
    },
    [leaveFullScreen],
  );

  if (state.kind === "asking") return null;
  if (state.kind === "unavailable" || state.kind === "disconnected" || state.kind === "retrying") {
    return (
      <p className="connector-app__note connector-app__note--alone" role="status">
        {state.kind === "retrying" ? "Opening app…" : state.reason}
        {state.kind === "disconnected" ? (
          <OctantButton onClick={() => void open(true)} size="sm" type="button" variant="ghost">
            Retry
          </OctantButton>
        ) : null}
      </p>
    );
  }
  const { app } = state;
  const leftOut = leftOutNote(app.leftOut);
  const name = `App from ${app.serverName}`;
  return (
    <section
      aria-label={name}
      className={
        fullScreen && state.kind === "running"
          ? "connector-app connector-app--full-screen"
          : "connector-app"
      }
      ref={section}
    >
      <div className="connector-app__bar">
        <p className="connector-app__label">
          <span className="connector-app__name">{name}</span>
          <span className="connector-app__origin"> · outside content</span>
        </p>
        <div className="connector-app__actions">
          {state.kind === "running" ? (
            <OctantButton
              onClick={fullScreen ? leaveFullScreen : () => enterFullScreen(true)}
              size="sm"
              type="button"
              variant="ghost"
            >
              {fullScreen ? (
                <Minimize2 aria-hidden="true" size={16} />
              ) : (
                <Maximize2 aria-hidden="true" size={16} />
              )}
              {fullScreen ? "Exit full screen" : "Full screen"}
            </OctantButton>
          ) : null}
          {state.kind === "running" ? (
            <OctantButton
              onClick={() => stop()}
              ref={stopButton}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Stop aria-hidden="true" size={16} weight="fill" />
              Stop
            </OctantButton>
          ) : (
            <OctantButton
              disabled={state.kind === "starting"}
              onClick={() => void start(app)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Play aria-hidden="true" size={16} />
              Run
            </OctantButton>
          )}
        </div>
      </div>
      {state.kind === "running" && displayNotice ? (
        <p className="connector-app__note" role="status">
          {displayNotice}
        </p>
      ) : null}
      {app.strict && state.kind !== "running" ? (
        <p className="connector-app__note">
          Strict is on, so the app waits for Run and its page may name no domain. In a browser a
          running page is not network-contained: if it loads another page, that page is not.
        </p>
      ) : null}
      {leftOut === undefined ? null : <p className="connector-app__note">{leftOut}</p>}
      {state.kind === "waiting" && state.note !== undefined ? (
        <p className="connector-app__note" role="status">
          {state.note}
        </p>
      ) : null}
      {state.kind === "running" ? (
        runsInDesktopApp() ? (
          <ConnectorAppSurface
            ask={askCall}
            clicked={clicked}
            fullScreen={fullScreen}
            hosts={app.hosts}
            // A new ticket is a new page: the surface and its counts start over.
            key={state.page}
            permissions={app.permissions}
            src={state.page}
            stop={stop}
            stopButton={stopButton}
            title={name}
          />
        ) : (
          <ConnectorAppFrame
            ask={askCall}
            clicked={clicked}
            fullScreen={fullScreen}
            // A new ticket is a new page: the frame and its counts start over.
            key={state.page}
            permissions={app.permissions}
            src={state.page}
            stop={stop}
            title={name}
          />
        )
      ) : null}
    </section>
  );
}

/**
 * What the app's page says over the bridge, wherever it is drawn. Each message
 * is only a claim: a height is clamped, an error's text is cut, and a page
 * that posts more than the renderer can afford is stopped.
 */
function useAppBridge(stop: (note: string) => void) {
  const [height, setHeight] = useState(UNSIZED_APP_HEIGHT);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const counted = useRef({ windowStart: Date.now(), received: 0 });
  const take = useCallback(
    (read: () => DesignBridgeMessage | undefined) => {
      // Counted before the message is read, so malformed messages flood too.
      const count = counted.current;
      const now = Date.now();
      if (now - count.windowStart >= 1_000) {
        count.windowStart = now;
        count.received = 0;
      }
      count.received += 1;
      if (count.received > RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND) {
        stop("The app sent more messages than Octant can read, so it was stopped.");
        return;
      }
      const message = read();
      if (message === undefined || message.type === "heartbeat") return;
      // The reader has already clamped the height to the running bounds.
      if (message.type === "size") {
        setHeight(message.height);
      } else if (message.type === "error") {
        setErrors((current) => [...current, message.message].slice(-RUNNING_DESIGN_MAX_ERRORS));
      }
      // An app is never asked for a step, so an answer to one is ignored.
    },
    [stop],
  );
  return { height, errors, take };
}

/** Prepares the desktop's prototype host for an app's hosts; the reason it could not, if any. */
async function prepareAppSurface(hosts: ReadonlyArray<string>): Promise<string | undefined> {
  const prepared = await prepareDesktopSurface(
    hosts.length === 0 ? undefined : { connectorAppHosts: hosts },
  );
  return prepared.status === "ready" ? undefined : prepared.reason;
}

function AppErrors(props: { readonly errors: ReadonlyArray<string> }) {
  if (props.errors.length === 0) return null;
  return (
    <ul aria-label="App errors" className="connector-app__errors">
      {props.errors.map((error, index) => (
        <li className="connector-app__note" key={`${String(index)}:${error}`}>
          {error}
        </li>
      ))}
    </ul>
  );
}

const currentScheme = () => workspaceScheme(document);

/**
 * The app's page in the desktop's prototype host: a process of its own whose
 * resolver and proxy reach only the hosts the page declared, drawn as pixels
 * on a canvas in the row. The host refuses every navigation and grants only
 * the declared permissions; its bridge messages arrive as the host's events.
 * The reserved shortcut moves focus to Stop.
 */
function ConnectorAppSurface(props: {
  readonly ask: (
    call: ConnectorAppCall,
    signal: AbortSignal,
  ) => Promise<ConnectorAppToolCallOutcome>;
  readonly clicked: RefObject<ClickedInApp>;
  readonly fullScreen: boolean;
  readonly src: string;
  readonly title: string;
  readonly hosts: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  readonly stop: (note: string) => void;
  readonly stopButton: RefObject<HTMLButtonElement | null>;
}) {
  const { stop, stopButton } = props;
  const { height, errors, take } = useAppBridge(stop);
  const scheme = useSyncExternalStore(watchWorkspaceTheme, currentScheme);
  const [width, setWidth] = useState(UNMEASURED_APP_WIDTH);
  const surface = useRef<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLElement | null) => {
    surface.current = node;
  }, []);

  useEffect(() => {
    const node = surface.current;
    if (node === null) return;
    const measure = () => {
      const measured = Math.round(node.getBoundingClientRect().width);
      if (measured > 0) setWidth(Math.min(MAX_APP_WIDTH, measured));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // The surface's page posts its calls through the prototype host; each
  // answer goes back through the main process to that page alone.
  const surfaceId = useRef<string | undefined>(undefined);
  const [readySurface, setReadySurface] = useState<string>();
  useEffect(() => {
    if (readySurface === undefined) return;
    const { id, payload } = connectorAppDisplayContext(props.fullScreen, scheme);
    void getInjectedHostBridge()
      ?.answerCanvasPrototypeAppCall?.(readySurface, id, payload)
      .catch(() => undefined);
  }, [readySurface, props.fullScreen, scheme]);
  const takeCall = useAppCalls(props.ask, (id, payload) => {
    const target = surfaceId.current;
    if (target === undefined) return;
    void getInjectedHostBridge()
      ?.answerCanvasPrototypeAppCall?.(target, id, payload)
      .catch(() => undefined);
  });
  const onBridge = useCallback(
    (payload: unknown, surface: string) => {
      if (surfaceId.current !== surface) {
        surfaceId.current = surface;
        setReadySurface(surface);
      }
      take(() => readDesignBridgePayload(payload));
      takeCall(payload);
    },
    [take, takeCall],
  );
  const onGone = useCallback(() => stop("The app's page went away, so it was stopped."), [stop]);
  const onLeave = useCallback(() => stopButton.current?.focus(), [stopButton]);
  // The window forwards the person's input to the page, so it sees each click.
  const wrapper = useRef<HTMLDivElement | null>(null);
  const lastClick = useRef(0);
  props.clicked.current = (use) => {
    const current =
      Date.now() - lastClick.current < CLICK_CURRENT_MS &&
      wrapper.current?.contains(document.activeElement) === true;
    // A page could otherwise open a burst of links from one click while the
    // click is still recent, so a granted link uses the click up.
    if (current && use?.spend === true) lastClick.current = 0;
    return current;
  };
  const shown = props.fullScreen ? fullScreenHeight() : height;

  return (
    <div
      onPointerDownCapture={() => {
        lastClick.current = Date.now();
      }}
      ref={wrapper}
      style={{ display: "contents" }}
    >
      <DesktopPrototypeSurface
        attach={attach}
        captureWheel={false}
        className="connector-app__frame"
        connectorApp={{ hosts: props.hosts, permissions: props.permissions }}
        height={shown}
        onBridge={onBridge}
        onGone={onGone}
        onLeave={onLeave}
        src={props.src}
        style={{ height: shown }}
        title={props.title}
        width={width}
      />
      <AppErrors errors={errors} />
    </div>
  );
}

/** A full-screen app fills the window below Octant's line. */
function fullScreenHeight(): number {
  return Math.max(UNSIZED_APP_HEIGHT, window.innerHeight - 96);
}

/**
 * The app's page in a frame. Only messages from this frame's own window on the
 * bridge channel are read. The page's first load is its own; a second is a
 * page it navigated to, which is removed.
 */
function ConnectorAppFrame(props: {
  readonly ask: (
    call: ConnectorAppCall,
    signal: AbortSignal,
  ) => Promise<ConnectorAppToolCallOutcome>;
  readonly clicked: RefObject<ClickedInApp>;
  readonly fullScreen: boolean;
  readonly src: string;
  readonly title: string;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  readonly stop: (note: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const loads = useRef(0);
  const { stop } = props;
  const { height, errors, take } = useAppBridge(stop);
  const scheme = useSyncExternalStore(watchWorkspaceTheme, currentScheme);
  const takeCall = useAppCalls(props.ask, (id, payload) => {
    frame.current?.contentWindow?.postMessage(
      { channel: CONNECTOR_APP_BRIDGE_CHANNEL, type: "app-result", id, payload },
      "*",
    );
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const page = frame.current?.contentWindow;
      if (page === null || page === undefined || event.source !== page) return;
      take(() => readDesignBridgeMessage(event, page));
      if (event.origin === "null") takeCall(event.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [take, takeCall]);

  const shareContext = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      connectorAppDisplayContext(props.fullScreen, scheme),
      "*",
    );
  }, [props.fullScreen, scheme]);
  useEffect(shareContext, [shareContext]);
  const countLoad = useCallback(() => {
    loads.current += 1;
    if (loads.current > 1) stop("The app opened another page, so it was stopped.");
    else shareContext();
  }, [stop, shareContext]);

  // A click in the frame activates this window too, and leaves the frame focused.
  props.clicked.current = () =>
    document.activeElement === frame.current && navigator.userActivation?.isActive === true;

  const allow = connectorAppAllow(props.permissions);
  return (
    <>
      <iframe
        className="connector-app__frame"
        onLoad={countLoad}
        ref={frame}
        referrerPolicy="no-referrer"
        sandbox={CONNECTOR_APP_SANDBOX}
        src={props.src}
        style={{ height: props.fullScreen ? fullScreenHeight() : height }}
        title={props.title}
        {...(allow === undefined ? {} : { allow })}
      />
      <AppErrors errors={errors} />
    </>
  );
}

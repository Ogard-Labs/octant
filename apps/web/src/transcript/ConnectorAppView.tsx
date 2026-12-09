import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  ConnectorAppPermission,
  ConnectorAppRunOutcome,
} from "@octant/contracts/connector-apps";
import { useCallback, useEffect, useRef, useState } from "react";
import { workspaceScheme } from "../canvas/blocks/designDocument";
import {
  readDesignBridgeMessage,
  RUNNING_DESIGN_MAX_ERRORS,
  RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND,
  runsInDesktopApp,
} from "../canvas/blocks/designRunningFrame";
import { OctantButton } from "../ui/base/OctantButton";
import { Play, Square } from "../ui/icons";

/**
 * The turn whose tool calls' apps a surface draws, and the host it reaches
 * them through. Only facts: the view builds each request when it is shown,
 * so the request code loads with the view and not with the transcript.
 */
export interface ConnectorAppTurn {
  /** Absent where the window has no Canvas client; the app is then unavailable. */
  readonly client: Pick<CanvasClient, "runConnectorApp"> | undefined;
  readonly mode: "chat" | "work" | "code";
  readonly threadId: string;
  /** A Chat attempt id, a Work turn's request id, or a Code operation id. */
  readonly turnId: string;
}
import "./connector-app.css";

type KeptApp = Extract<ConnectorAppRunOutcome, { readonly kind: "ready" }>;

type AppState =
  | { readonly kind: "asking" }
  | { readonly kind: "unavailable"; readonly reason: string }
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

const UNREACHABLE = "Octant could not reach this computer for this app.";

/**
 * Asks the host for the app one call kept: its row facts, and with `run` a
 * one-load ticket for its page. A host that cannot be reached is an
 * unavailable app, never a throw.
 *
 * The desktop app asks for nothing: a running page there must run in the
 * prototype host, never in a frame of the app's own renderer (a page policy
 * does not cover WebRTC or the app's resolver), and that host does not draw
 * app pages yet.
 */
async function askForApp(
  turn: ConnectorAppTurn,
  toolCallId: string,
  run: boolean,
): Promise<ConnectorAppRunOutcome> {
  if (runsInDesktopApp()) {
    return {
      kind: "unavailable",
      reason: "Connector apps do not run in the desktop app yet. Open this thread in a browser.",
    };
  }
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
      platform: "web",
      ...(run ? { scheme: workspaceScheme(document) } : {}),
    });
  } catch {
    return { kind: "unavailable", reason: UNREACHABLE };
  }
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
    async (app: KeptApp) => {
      generation.current += 1;
      const mine = generation.current;
      setState({ kind: "starting", app });
      const outcome = await askForApp(turn.current, toolCallId, true);
      if (mine !== generation.current) return;
      if (outcome.kind === "unavailable") {
        setState({ kind: "unavailable", reason: outcome.reason });
      } else if (outcome.page === undefined) {
        setState({
          kind: "waiting",
          app: outcome,
          note: "This computer did not offer the app's page.",
        });
      } else {
        setState({ kind: "running", app: outcome, page: outcome.page });
      }
    },
    [toolCallId],
  );

  useEffect(() => {
    generation.current += 1;
    const mine = generation.current;
    void (async () => {
      const outcome = await askForApp(turn.current, toolCallId, false);
      if (mine !== generation.current) return;
      if (outcome.kind === "unavailable") {
        setState({ kind: "unavailable", reason: outcome.reason });
      } else if (outcome.strict) {
        setState({ kind: "waiting", app: outcome });
      } else {
        void start(outcome);
      }
    })();
    return () => {
      generation.current += 1;
    };
  }, [start, toolCallId]);

  const stop = useCallback((note?: string) => {
    generation.current += 1;
    setState((current) =>
      current.kind === "running" || current.kind === "starting"
        ? { kind: "waiting", app: current.app, ...(note === undefined ? {} : { note }) }
        : current,
    );
  }, []);

  if (state.kind === "asking") return null;
  if (state.kind === "unavailable") {
    return (
      <p className="connector-app__note connector-app__note--alone" role="note">
        {state.reason}
      </p>
    );
  }
  const { app } = state;
  const leftOut = leftOutNote(app.leftOut);
  const name = `App from ${app.serverName}`;
  return (
    <section aria-label={name} className="connector-app">
      <div className="connector-app__bar">
        <p className="connector-app__label">{name} · outside content</p>
        {state.kind === "running" ? (
          <OctantButton onClick={() => stop()} size="sm" type="button" variant="ghost">
            <Square aria-hidden="true" size={12} />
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
            <Play aria-hidden="true" size={12} />
            Run
          </OctantButton>
        )}
      </div>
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
        <ConnectorAppFrame
          // A new ticket is a new page: the frame and its counts start over.
          key={state.page}
          permissions={app.permissions}
          src={state.page}
          stop={stop}
          title={name}
        />
      ) : null}
    </section>
  );
}

/**
 * The app's page in a frame. Only messages from this frame's own window on the
 * bridge channel are read, and each is only a claim: a height is clamped, an
 * error's text is cut, and a page that posts more than the renderer can afford
 * is stopped. The page's first load is its own; a second is a page it
 * navigated to, which is removed.
 */
function ConnectorAppFrame(props: {
  readonly src: string;
  readonly title: string;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  readonly stop: (note: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const loads = useRef(0);
  const [height, setHeight] = useState(UNSIZED_APP_HEIGHT);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const { stop } = props;

  useEffect(() => {
    let windowStart = Date.now();
    let received = 0;
    const onMessage = (event: MessageEvent) => {
      const page = frame.current?.contentWindow;
      if (page === null || page === undefined || event.source !== page) return;
      // Counted before the message is read, so malformed messages flood too.
      const now = Date.now();
      if (now - windowStart >= 1_000) {
        windowStart = now;
        received = 0;
      }
      received += 1;
      if (received > RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND) {
        stop("The app sent more messages than Octant can read, so it was stopped.");
        return;
      }
      const message = readDesignBridgeMessage(event, page);
      if (message === undefined || message.type === "heartbeat") return;
      // The reader has already clamped the height to the running bounds.
      if (message.type === "size") {
        setHeight(message.height);
      } else {
        setErrors((current) => [...current, message.message].slice(-RUNNING_DESIGN_MAX_ERRORS));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [stop]);

  const countLoad = useCallback(() => {
    loads.current += 1;
    if (loads.current > 1) stop("The app opened another page, so it was stopped.");
  }, [stop]);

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
        style={{ height }}
        title={props.title}
        {...(allow === undefined ? {} : { allow })}
      />
      {errors.length === 0 ? null : (
        <ul aria-label="App errors" className="connector-app__errors">
          {errors.map((error, index) => (
            <li className="connector-app__note" key={`${String(index)}:${error}`}>
              {error}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

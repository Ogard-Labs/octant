import "../styles/canvas-design-player.css";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { CircleDot, Stop } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import {
  designRecordingFileName,
  saveDesignRecording,
  type DesignRecording,
} from "./designRecording";
import {
  browserTabCapture,
  captureThisTab,
  tabRecordingSupport,
  TAB_RECORDING_REFUSED,
  type TabCapture,
  type TabCapturePort,
  type TabRecordingSupport,
} from "./tabRecording";

/**
 * Where a player's tab capture comes from: this window's own, unless a
 * surface hands another (a scene showing a browser that cannot crop).
 */
export const TabCaptureContext = createContext<() => TabCapturePort>(browserTabCapture);

/** Where a recording of a player stands. */
export type TabRecordingState =
  | { readonly kind: "idle" }
  /** The browser's share prompt is open. */
  | { readonly kind: "asking" }
  /** The tab is captured and waits for the player to be ready. */
  | { readonly kind: "captured" }
  | { readonly kind: "recording" }
  | { readonly kind: "done"; readonly message: string };

export interface TabRecorder {
  readonly support: TabRecordingSupport;
  readonly state: TabRecordingState;
  /** Opens the browser's prompt; call it from the press. Resolves to the capture, or nothing. */
  readonly capture: () => Promise<TabCapture | undefined>;
  /** Crops the capture to `player` and records it, then saves the video. */
  readonly record: (capture: TabCapture, player: Element | null, seconds: number) => Promise<void>;
  /** Lets a capture go unrecorded, when what it waited for did not come. */
  readonly release: (capture: TabCapture) => void;
  readonly stop: () => void;
}

/** The page's mark while a recording limited only by the crop runs. */
export const TAB_RECORDING_CROPPED = "data-octant-recording-cropped";

/** Recordings limited only by the crop, running now in this window. */
let croppedRecordings = 0;

/**
 * Marks the page while a recording limited only by the crop runs, so the
 * player's style keeps Octant's own tooltips and toasts off the screen: the
 * crop records whatever is drawn over the player's box. Element Capture
 * leaves anything drawn over the player out, so it needs no mark.
 */
function markCroppedRecording(): () => void {
  croppedRecordings += 1;
  document.documentElement.setAttribute(TAB_RECORDING_CROPPED, "");
  let cleared = false;
  return () => {
    if (cleared) return;
    cleared = true;
    croppedRecordings -= 1;
    if (croppedRecordings === 0) document.documentElement.removeAttribute(TAB_RECORDING_CROPPED);
  };
}

/**
 * A player's recording through the browser's capture of this tab, saved
 * under `title` on this computer. A capture held, or a recording running,
 * when the player closes is let go, or stopped and saved; a player that
 * closes while the capture is being limited to it records nothing.
 */
export function useTabRecording(title: string): TabRecorder {
  // The capture is read once, for the player's life.
  const port = useContext(TabCaptureContext);
  const [tabPort] = useState<TabCapturePort>(port);
  const [support] = useState(() => tabRecordingSupport(tabPort));
  const [state, setState] = useState<TabRecordingState>({ kind: "idle" });
  const held = useRef<TabCapture | undefined>(undefined);
  const active = useRef<DesignRecording | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      held.current?.release();
      active.current?.stop();
    };
  }, []);

  const capture = useCallback(async () => {
    setState({ kind: "asking" });
    const result = await captureThisTab(tabPort);
    if (result.kind === "refused") {
      setState({ kind: "done", message: result.message });
      return undefined;
    }
    held.current = result.capture;
    setState({ kind: "captured" });
    return result.capture;
  }, [tabPort]);

  const record = useCallback(
    async (captured: TabCapture, player: Element | null, seconds: number) => {
      if (held.current === captured) held.current = undefined;
      if (player === null) {
        captured.release();
        setState({ kind: "done", message: TAB_RECORDING_REFUSED.failed });
        return;
      }
      const started = await captured.record(player, seconds, () => mounted.current);
      if (started.kind === "refused") {
        setState({ kind: "done", message: started.message });
        return;
      }
      const recording = started.recording;
      const unmark = started.limit === "region" ? markCroppedRecording() : undefined;
      void recording.outcome.then(unmark, unmark);
      // Closed in the moment the recording began: it ends with the player.
      if (!mounted.current) recording.stop();
      active.current = recording;
      setState({ kind: "recording" });
      // A recording that ends as the player closes is still saved: it is
      // the person's work, and only the line saying so has nowhere to show.
      try {
        const outcome = await recording.outcome;
        if (active.current === recording) active.current = undefined;
        if (outcome.kind === "failed") {
          setState({ kind: "done", message: TAB_RECORDING_REFUSED.failed });
          return;
        }
        const fileName = designRecordingFileName(title, outcome.extension);
        setState({
          kind: "done",
          message: saveDesignRecording(outcome.video, fileName)
            ? `Saved ${fileName}.`
            : "Octant could not save the recording.",
        });
      } catch {
        setState({ kind: "done", message: "Octant could not save the recording." });
      }
    },
    [title],
  );

  const release = useCallback((captured: TabCapture) => {
    if (held.current === captured) held.current = undefined;
    captured.release();
    setState((current) => (current.kind === "captured" ? { kind: "idle" } : current));
  }, []);

  const stop = useCallback(() => active.current?.stop(), []);
  return { support, state, capture, record, release, stop };
}

/**
 * Record, or Stop recording, for a player. Where the browser cannot record
 * just the player there is no button, and `TabRecordNote` says why under the
 * player's bar: an off button read as one that was on.
 */
export function TabRecordButton(props: {
  readonly recorder: TabRecorder;
  readonly onRecord: () => void;
  readonly label?: string;
  readonly variant?: "ghost" | "secondary";
  /** Whether the button says Recording beside itself; a host that says so already passes false. */
  readonly showStatus?: boolean;
}) {
  const { recorder } = props;
  if (recorder.state.kind === "recording") {
    return (
      <>
        {props.showStatus === false ? null : (
          <span className="canvas-record__status" role="status">
            <OctantStatusDot live small tone="danger" />
            Recording
          </span>
        )}
        <OctantButton
          data-testid="tab-stop-recording"
          onClick={recorder.stop}
          size="sm"
          type="button"
          variant={props.variant ?? "ghost"}
        >
          <Stop aria-hidden="true" size={16} />
          Stop recording
        </OctantButton>
      </>
    );
  }
  if (recorder.support.kind === "unavailable") return null;
  return (
    <OctantButton
      data-testid="tab-record"
      disabled={recorder.state.kind === "asking" || recorder.state.kind === "captured"}
      onClick={props.onRecord}
      size="sm"
      type="button"
      variant={props.variant ?? "ghost"}
    >
      <CircleDot aria-hidden="true" size={16} />
      {props.label ?? "Record"}
    </OctantButton>
  );
}

/**
 * Why there is no Record, said in its place for as long as the browser cannot
 * record, or how the last recording ended, said as it ends; nothing otherwise.
 */
export function TabRecordNote(props: {
  readonly recorder: TabRecorder;
  readonly className: string;
}) {
  const { recorder } = props;
  if (recorder.support.kind === "unavailable") {
    return (
      <p className={props.className} data-testid="tab-record-note">
        {recorder.support.reason}
      </p>
    );
  }
  if (recorder.state.kind !== "done") return null;
  return (
    <p className={props.className} data-testid="tab-record-note" role="status">
      {recorder.state.message}
    </p>
  );
}

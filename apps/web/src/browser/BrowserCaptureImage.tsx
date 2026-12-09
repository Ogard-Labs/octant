import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserCapture, BrowserThreadId } from "@octant/contracts";
import { browserRecordingStillFrame } from "@octant/domain";
import { Play } from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";

export function BrowserCaptureImage(props: {
  readonly capture: BrowserCapture;
  readonly client: BrowserAutomationClient;
  readonly threadId: BrowserThreadId;
  readonly className: string;
  /**
   * Whether a recording moves. A recording is shown still (its first frame)
   * unless the person opened it to play, so a thread with recordings never
   * moves by itself. A screenshot ignores this. A video recording plays from
   * a `blob:` address, which is all the window's media rule admits.
   */
  readonly play?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string | undefined>(undefined);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const readCapture = props.client.readCapture;
    setDataUrl(undefined);
    setUnavailable(false);
    if (readCapture === undefined) return;
    const controller = new AbortController();
    void readCapture
      .call(
        props.client,
        { threadId: props.threadId, captureId: props.capture.captureId },
        controller.signal,
      )
      .then((image) => {
        if (!controller.signal.aborted) setDataUrl(image.dataUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => controller.abort();
  }, [props.capture.captureId, props.client, props.threadId]);

  const recording = props.capture.recording !== undefined;
  const video = props.capture.mime === "video/webm";
  const still = useMemo(
    () => (recording && !video && dataUrl !== undefined ? browserCaptureStill(dataUrl) : undefined),
    [dataUrl, recording, video],
  );
  const [videoUrl, setVideoUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    setVideoUrl(undefined);
    if (!video || dataUrl === undefined) return;
    const bytes = dataUrlBytes(dataUrl);
    if (bytes === undefined) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: "video/webm" }));
    setVideoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [dataUrl, video]);
  const player = useRef<HTMLVideoElement>(null);
  const playing = props.play === true;
  useEffect(() => {
    const element = player.current;
    if (element === null) return;
    if (playing) {
      void element.play().catch(() => undefined);
    } else {
      element.pause();
      // Back to the first frame, the still a recording shows until played.
      element.currentTime = 0;
    }
  }, [playing, videoUrl]);

  if (unavailable) {
    return <span aria-label="Capture is unavailable" className={props.className} role="img" />;
  }
  if (dataUrl === undefined) return <span aria-hidden="true" className={props.className} />;
  if (video) {
    if (videoUrl === undefined) return <span aria-hidden="true" className={props.className} />;
    return (
      <video
        aria-label={`Recording of ${captureLabel(props.capture)}`}
        className={props.className}
        loop
        muted
        playsInline
        preload="auto"
        ref={player}
        src={videoUrl}
      />
    );
  }
  const shown = recording && props.play !== true ? (still ?? dataUrl) : dataUrl;
  // The contract constrains the data URL to an image, so this never loads a
  // network or local resource.
  return (
    <img
      alt={`${recording ? "Recording" : "Capture"} of ${captureLabel(props.capture)}`}
      className={props.className}
      draggable={false}
      src={shown}
    />
  );
}

/**
 * The play mark over a recording's still picture: a shape, not only a word,
 * so a recording reads as one at a glance, with its length beside it.
 */
export function BrowserRecordingBadge(props: { readonly capture: BrowserCapture }) {
  const recording = props.capture.recording;
  if (recording === undefined) return null;
  return (
    <span aria-hidden="true" className="browser-capture__badge">
      <Play className="browser-capture__badge-icon" size={12} />
      {recordingLength(recording.durationMs)}
    </span>
  );
}

export function captureLabel(capture: BrowserCapture): string {
  return capture.title ?? capture.origin;
}

/** "2.3 s": a recording's length as the badge and the caption say it. */
export function recordingLength(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)} s`;
}

/** A data URL's bytes; undefined when it is not base64. */
function dataUrlBytes(dataUrl: string): Uint8Array<ArrayBuffer> | undefined {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return undefined;
  try {
    return Uint8Array.from(atob(dataUrl.slice(comma + 1)), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The first frame of an animated PNG an earlier build kept, as a still image
 * data URL; undefined when it is not one.
 */
function browserCaptureStill(dataUrl: string): string | undefined {
  const bytes = dataUrlBytes(dataUrl);
  if (bytes === undefined) return undefined;
  const still = browserRecordingStillFrame(bytes);
  if (still === undefined) return undefined;
  let text = "";
  for (let offset = 0; offset < still.length; offset += 0x8000) {
    text += String.fromCharCode(...still.subarray(offset, offset + 0x8000));
  }
  return `data:image/png;base64,${btoa(text)}`;
}

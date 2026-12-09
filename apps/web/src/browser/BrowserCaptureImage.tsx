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
   * a `blob:` address, which is all the window's media rule admits. Given at
   * all, this is the view the person opened, and only it reads a video.
   */
  readonly play?: boolean;
}) {
  const video = props.capture.mime === "video/webm";
  const playing = props.play === true;
  const [dataUrl, setDataUrl] = useState<string | undefined>(undefined);
  const [unavailable, setUnavailable] = useState(false);

  // A picture is read as it is shown. A video, which may be up to 200 MiB, is
  // read only once the person opens it to play, and kept only as the bytes
  // behind its `blob:` address: its data URL is let go once decoded.
  useEffect(() => {
    const readCapture = props.client.readCapture;
    setDataUrl(undefined);
    setUnavailable(false);
    if (readCapture === undefined || video) return;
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
  }, [props.capture.captureId, props.client, props.threadId, video]);

  // A video's tile shows its poster, the small JPEG of its first kept frame,
  // read on its own so the tile never reads the video. A recording without
  // one (kept before posters, or one whose poster could not be drawn) keeps
  // the play mark: a missing poster is not an unavailable capture.
  const [posterUrl, setPosterUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    setPosterUrl(undefined);
    const readCapture = props.client.readCapture;
    if (!video || readCapture === undefined) return;
    const controller = new AbortController();
    void readCapture
      .call(
        props.client,
        { threadId: props.threadId, captureId: props.capture.captureId, poster: true },
        controller.signal,
      )
      .then((image) => {
        if (!controller.signal.aborted && image.dataUrl.startsWith("data:image/jpeg;"))
          setPosterUrl(image.dataUrl);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [props.capture.captureId, props.client, props.threadId, video]);

  // Only the view the person opened to watch it (the one given `play`) reads
  // a video; a thumbnail never does.
  const videoRequested = video && props.play !== undefined;
  const [videoUrl, setVideoUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    setVideoUrl(undefined);
    const readCapture = props.client.readCapture;
    if (!videoRequested || readCapture === undefined) return;
    setUnavailable(false);
    const controller = new AbortController();
    let url: string | undefined;
    void readCapture
      .call(
        props.client,
        { threadId: props.threadId, captureId: props.capture.captureId },
        controller.signal,
      )
      .then((image) => {
        if (controller.signal.aborted) return;
        // Decoded here rather than fetched: the window's connect rule admits
        // no `data:` address.
        const bytes = dataUrlBytes(image.dataUrl);
        if (bytes === undefined) {
          setUnavailable(true);
          return;
        }
        url = URL.createObjectURL(new Blob([bytes], { type: "video/webm" }));
        setVideoUrl(url);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => {
      controller.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [props.capture.captureId, props.client, props.threadId, videoRequested]);

  const recording = props.capture.recording !== undefined;
  const still = useMemo(
    () => (recording && !video && dataUrl !== undefined ? browserCaptureStill(dataUrl) : undefined),
    [dataUrl, recording, video],
  );
  const player = useRef<HTMLVideoElement>(null);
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
  if (video) {
    // A thumbnail reads no frame of the video: it shows the poster, or, with
    // none, shows as a recording by the play mark and length beside it.
    if (videoUrl === undefined && posterUrl !== undefined)
      return (
        <img
          alt={`Recording of ${captureLabel(props.capture)}`}
          className={props.className}
          draggable={false}
          src={posterUrl}
        />
      );
    if (videoUrl === undefined)
      return (
        <span
          aria-label={`Recording of ${captureLabel(props.capture)}`}
          className={props.className}
          role="img"
        />
      );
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
  if (dataUrl === undefined) return <span aria-hidden="true" className={props.className} />;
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
  const base64 = dataUrl.slice(comma + 1);
  try {
    // Decoded natively where the engine has it (the desktop app's does): a
    // 200 MiB video decoded through `atob` and a call per byte held about
    // 1.1 GiB and ran 200 million callbacks on the main thread. A paired
    // device's own browser may lack it, and decodes the slower way.
    const native: unknown = Reflect.get(Uint8Array, "fromBase64");
    if (typeof native === "function") {
      const decoded: unknown = native.call(Uint8Array, base64);
      if (decoded instanceof Uint8Array && decoded.buffer instanceof ArrayBuffer)
        return new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    }
    const text = atob(base64);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
    return bytes;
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

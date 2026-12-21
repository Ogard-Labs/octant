/**
 * Recording a running prototype, or Play, to a video file.
 *
 * The desktop app paints a running prototype's pixels onto a canvas of
 * Octant's own, so that canvas is the one picture of the page this window can
 * read. The runtime's own media recorder records it as it is painted, at no
 * more than thirty frames a second; nothing is added to the bundle and no
 * muxer is needed. The video is saved on this computer and sent nowhere. A
 * browser draws a prototype in a sandboxed frame whose pixels this window
 * cannot read, which is the point of the sandbox; there, and for Play, the
 * same recorder records the browser's own capture of this tab, which the
 * person grants and which is cropped to the player (see `tabRecording.ts`).
 */

/** A recording the person did not stop ends here, so a forgotten one stays small. */
export const DESIGN_RECORDING_MAX_SECONDS = 300;

const FRAME_RATE = 30;
const BITS_PER_SECOND = 8_000_000;

export interface DesignRecordingFormat {
  readonly mimeType: string;
  readonly extension: "mp4" | "webm";
}

// MP4 plays everywhere a video is shared, so it is asked for first.
const FORMATS: ReadonlyArray<DesignRecordingFormat> = [
  { mimeType: "video/mp4;codecs=avc1.42E01E", extension: "mp4" },
  { mimeType: "video/mp4", extension: "mp4" },
  { mimeType: "video/webm;codecs=vp9", extension: "webm" },
  { mimeType: "video/webm", extension: "webm" },
];

/** The first format the runtime records, or `undefined` when it records none. */
export function designRecordingFormat(
  isTypeSupported: (mimeType: string) => boolean,
): DesignRecordingFormat | undefined {
  return FORMATS.find((format) => isTypeSupported(format.mimeType));
}

/** Whether this window can record a prototype's canvas at all. */
export function designRecordingSupported(): boolean {
  return (
    typeof MediaRecorder === "function" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function" &&
    designRecordingFormat((mimeType) => MediaRecorder.isTypeSupported(mimeType)) !== undefined
  );
}

export type DesignRecordingOutcome =
  | { readonly kind: "recorded"; readonly video: Blob; readonly extension: "mp4" | "webm" }
  | { readonly kind: "failed" };

export interface DesignRecording {
  /** Ends the recording now; the outcome settles with what was recorded. */
  readonly stop: () => void;
  readonly outcome: Promise<DesignRecordingOutcome>;
}

/**
 * Records `canvas` for `seconds`, or until stopped. Returns `undefined` when
 * the runtime records no format or the canvas gives no stream.
 */
export function startDesignRecording(
  canvas: HTMLCanvasElement,
  seconds: number,
): DesignRecording | undefined {
  if (typeof canvas.captureStream !== "function") return undefined;
  let stream: MediaStream;
  try {
    stream = canvas.captureStream(FRAME_RATE);
  } catch {
    return undefined;
  }
  const recording = recordDesignStream(stream, seconds);
  if (recording === undefined) for (const track of stream.getTracks()) track.stop();
  return recording;
}

/**
 * Records `stream` for `seconds`, or until stopped, and ends its tracks when
 * the recording ends. Returns `undefined`, the tracks left to the caller, when
 * the runtime records no format or refuses the stream.
 */
export function recordDesignStream(
  stream: MediaStream,
  seconds: number,
): DesignRecording | undefined {
  if (typeof MediaRecorder !== "function") return undefined;
  const format = designRecordingFormat((mimeType) => MediaRecorder.isTypeSupported(mimeType));
  if (format === undefined) return undefined;
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: format.mimeType,
      videoBitsPerSecond: BITS_PER_SECOND,
    });
  } catch {
    return undefined;
  }
  const chunks: Blob[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  const outcome = new Promise<DesignRecordingOutcome>((resolve) => {
    const finish = (result: DesignRecordingOutcome) => {
      clearTimeout(timer);
      for (const track of stream.getTracks()) track.stop();
      resolve(result);
    };
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener("error", () => finish({ kind: "failed" }));
    recorder.addEventListener("stop", () => {
      const type = format.mimeType.split(";")[0] ?? format.mimeType;
      finish(
        chunks.length === 0
          ? { kind: "failed" }
          : { kind: "recorded", video: new Blob(chunks, { type }), extension: format.extension },
      );
    });
  });
  recorder.start(1_000);
  const limit = Math.min(Math.max(seconds, 1), DESIGN_RECORDING_MAX_SECONDS);
  timer = setTimeout(stop, limit * 1_000);
  return { stop, outcome };
}

/** A file name from the design's title, safe on every system the app runs on. */
export function designRecordingFileName(title: string, extension: "mp4" | "webm"): string {
  const stem = title
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return `${stem.length === 0 ? "Prototype" : stem} recording.${extension}`;
}

/**
 * Saves the video through the window's own download, on this computer.
 * Returns whether the download started; a window that cannot save, or a
 * save that fails, answers `false` rather than throwing, so the recording
 * ends with a line the person can read.
 */
export function saveDesignRecording(video: Blob, fileName: string): boolean {
  let url: string | undefined;
  try {
    url = URL.createObjectURL(video);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } catch {
    return false;
  } finally {
    // The download has its own copy once it starts; a moment later the
    // address is let go.
    const made = url;
    if (made !== undefined) setTimeout(() => URL.revokeObjectURL(made), 1_000);
  }
}

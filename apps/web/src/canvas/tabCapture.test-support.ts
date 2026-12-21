import type { TabCaptureOptions, TabCapturePort } from "./tabRecording";

/** A media recorder that writes MP4 and hands over one chunk when it stops. */
export class FakeMediaRecorder extends EventTarget {
  static readonly made: FakeMediaRecorder[] = [];
  static isTypeSupported(mimeType: string): boolean {
    return mimeType.startsWith("video/mp4");
  }
  state: "inactive" | "recording" = "inactive";
  readonly mimeType: string;
  readonly stream: unknown;
  constructor(stream: unknown, options: { readonly mimeType: string }) {
    super();
    this.stream = stream;
    this.mimeType = options.mimeType;
    FakeMediaRecorder.made.push(this);
  }
  start(): void {
    this.state = "recording";
  }
  stop(): void {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["frame"]) }));
    this.dispatchEvent(new Event("stop"));
  }
}

/** One captured track, which says what surface it shows and ends as a real one does. */
export class FakeCaptureTrack extends EventTarget {
  readyState: "live" | "ended" = "live";
  readonly kind: "audio" | "video";
  readonly #surface: string;
  constructor(kind: "audio" | "video", surface: string) {
    super();
    this.kind = kind;
    this.#surface = surface;
  }
  getSettings(): { readonly displaySurface: string } {
    return { displaySurface: this.#surface };
  }
  stop(): void {
    this.readyState = "ended";
  }
  /** The browser's own Stop sharing. */
  endFromBrowser(): void {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}

export interface FakeTabCapture {
  readonly port: TabCapturePort;
  readonly asked: TabCaptureOptions[];
  readonly restricted: Element[];
  readonly cropped: Element[];
  readonly tracks: FakeCaptureTrack[];
}

/**
 * A window's tab capture as a test describes it: what the person picks in the
 * prompt (this tab, a window, a screen, or nothing), whether sound came with
 * it, and whether the element limit and the crop take, which they do only for
 * this tab. A browser has Element Capture only where a test says so, and
 * `restricts: "fails"` has it refuse even this tab.
 */
export function fakeTabCapture(
  options: {
    readonly picks?: "this-tab" | "other-tab" | "window" | "monitor" | "nothing";
    readonly withSound?: boolean;
    readonly restricts?: boolean | "fails";
    readonly crops?: boolean;
    readonly records?: boolean;
  } = {},
): FakeTabCapture {
  const picks = options.picks ?? "this-tab";
  const asked: TabCaptureOptions[] = [];
  const restricted: Element[] = [];
  const cropped: Element[] = [];
  const tracks: FakeCaptureTrack[] = [];
  const port: TabCapturePort = {
    getDisplayMedia: async (ask) => {
      asked.push(ask);
      if (picks === "nothing") throw new DOMException("Permission denied", "NotAllowedError");
      const surface = picks === "this-tab" || picks === "other-tab" ? "browser" : picks;
      tracks.push(new FakeCaptureTrack("video", surface));
      if (options.withSound === true) tracks.push(new FakeCaptureTrack("audio", surface));
      const video = tracks.filter((track) => track.kind === "video");
      const audio = tracks.filter((track) => track.kind === "audio");
      const stream = {
        getTracks: () => [...tracks],
        getVideoTracks: () => video,
        getAudioTracks: () => audio,
      };
      return stream as unknown as MediaStream;
    },
    ...(options.restricts === undefined || options.restricts === false
      ? {}
      : {
          restrictTo: async (_track: MediaStreamTrack, element: Element) => {
            // Element Capture limits only a capture of the tab that holds the element.
            if (picks !== "this-tab" || options.restricts === "fails") {
              throw new DOMException("Not this tab", "NotSupportedError");
            }
            restricted.push(element);
          },
        }),
    ...(options.crops === false
      ? {}
      : {
          cropTo: async (_track: MediaStreamTrack, element: Element) => {
            // Region Capture crops only a capture of the tab that holds the element.
            if (picks !== "this-tab") {
              throw new DOMException("Not this tab", "NotSupportedError");
            }
            cropped.push(element);
          },
        }),
    isTypeSupported: (mimeType) => options.records !== false && mimeType.startsWith("video/mp4"),
  };
  return { port, asked, restricted, cropped, tracks };
}

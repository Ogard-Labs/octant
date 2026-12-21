import { designRecordingFormat, recordDesignStream, type DesignRecording } from "./designRecording";

/**
 * Recording a player in this tab: Play, or a design run in a browser frame.
 *
 * A browser draws a running frame in a sandbox whose pixels this window
 * cannot read. The browser's own tab capture can, once the person allows it:
 * Record opens the browser's share prompt, which offers this tab first, and
 * nothing is recorded until the person picks it. The capture is then checked
 * to be this tab, and Region Capture crops it to the player, so nothing else
 * on the page reaches the video. Cropping succeeds only on a capture of the
 * tab that holds the player, so it is also the proof the person chose this
 * tab. The runtime's media recorder records what the crop leaves, video
 * alone, and the file is saved on this computer and sent nowhere.
 *
 * Only a browser that can crop offers it; elsewhere there is no Record, and
 * a line says why in its place. In the desktop app the window's session answers the prompt itself,
 * granting the window's own page alone, as video, on the press.
 */

/** What this window offers for recording a tab, each absent where the browser has none. */
export interface TabCapturePort {
  /** The browser's share prompt. */
  readonly getDisplayMedia?: (options: TabCaptureOptions) => Promise<MediaStream>;
  /**
   * Crops a capture to an element of this tab. It rejects for a capture of
   * anything but the tab that holds the element.
   */
  readonly cropTo?: (track: MediaStreamTrack, element: Element) => Promise<void>;
  /** Whether the runtime's media recorder writes a type. */
  readonly isTypeSupported?: (mimeType: string) => boolean;
}

/** The prompt's ask: this tab first, video alone, and no switching away. */
export interface TabCaptureOptions {
  readonly video: { readonly displaySurface: "browser"; readonly frameRate: number };
  readonly audio: false;
  readonly preferCurrentTab: true;
  readonly selfBrowserSurface: "include";
  readonly surfaceSwitching: "exclude";
  readonly systemAudio: "exclude";
  readonly monitorTypeSurfaces: "exclude";
}

const TAB_CAPTURE_OPTIONS: TabCaptureOptions = {
  video: { displaySurface: "browser", frameRate: 30 },
  audio: false,
  preferCurrentTab: true,
  selfBrowserSurface: "include",
  surfaceSwitching: "exclude",
  systemAudio: "exclude",
  monitorTypeSurfaces: "exclude",
};

/** This window's own share prompt, crop, and recorder. */
export function browserTabCapture(): TabCapturePort {
  const mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const cropTarget: unknown = Reflect.get(globalThis, "CropTarget");
  const fromElement: unknown =
    typeof cropTarget === "function" ? Reflect.get(cropTarget, "fromElement") : undefined;
  return {
    ...(typeof mediaDevices?.getDisplayMedia === "function"
      ? {
          getDisplayMedia: (options: TabCaptureOptions) => mediaDevices.getDisplayMedia(options),
        }
      : {}),
    ...(typeof fromElement === "function"
      ? {
          cropTo: async (track: MediaStreamTrack, element: Element) => {
            const crop: unknown = Reflect.get(track, "cropTo");
            if (typeof crop !== "function") throw new TypeError("This capture cannot be cropped.");
            const target: unknown = await Reflect.apply(fromElement, cropTarget, [element]);
            await Reflect.apply(crop, track, [target]);
          },
        }
      : {}),
    ...(typeof MediaRecorder === "function"
      ? { isTypeSupported: (mimeType: string) => MediaRecorder.isTypeSupported(mimeType) }
      : {}),
  };
}

export type TabRecordingSupport =
  | { readonly kind: "available" }
  | { readonly kind: "unavailable"; readonly reason: string };

/** Why there is no Record, in the words the player shows in its place. */
export const TAB_RECORDING_UNAVAILABLE = {
  noCapture: "Recording is off: this browser can't record a tab.",
  noCrop: "Recording is off: this browser can't limit a recording to the frame.",
  noFormat: "Recording is off: this browser records no video Octant can save.",
} as const;

/** Whether this window can record a player, or why not. */
export function tabRecordingSupport(port: TabCapturePort): TabRecordingSupport {
  if (port.getDisplayMedia === undefined) {
    return { kind: "unavailable", reason: TAB_RECORDING_UNAVAILABLE.noCapture };
  }
  if (port.cropTo === undefined) {
    return { kind: "unavailable", reason: TAB_RECORDING_UNAVAILABLE.noCrop };
  }
  if (
    port.isTypeSupported === undefined ||
    designRecordingFormat(port.isTypeSupported) === undefined
  ) {
    return { kind: "unavailable", reason: TAB_RECORDING_UNAVAILABLE.noFormat };
  }
  return { kind: "available" };
}

/** What a refused recording says. */
export const TAB_RECORDING_REFUSED = {
  dismissed: "Nothing was recorded: the browser's prompt was closed.",
  notThisTab:
    "Nothing was recorded: that was not this tab. To record, choose this tab when the browser asks.",
  failed: "Octant could not record this player.",
} as const;

export type TabRecordingStart =
  | { readonly kind: "recording"; readonly recording: DesignRecording }
  | { readonly kind: "refused"; readonly message: string };

/** A capture of this tab, held until it records or is let go. */
export interface TabCapture {
  /**
   * Crops the capture to `player` and records it for `seconds`, or until
   * stopped; refused, and let go, when the capture is not of this tab.
   */
  readonly record: (player: Element, seconds: number) => Promise<TabRecordingStart>;
  /** Lets the capture go without recording. */
  readonly release: () => void;
}

export type TabCaptureResult =
  | { readonly kind: "captured"; readonly capture: TabCapture }
  | { readonly kind: "refused"; readonly message: string };

/**
 * Opens the browser's share prompt for this tab, video alone. Call it from
 * the person's press: the prompt opens only for one. A capture that is not a
 * browser tab, or that carries sound or more than one picture, is let go and
 * refused before anything is recorded.
 */
export async function captureThisTab(port: TabCapturePort): Promise<TabCaptureResult> {
  const support = tabRecordingSupport(port);
  if (support.kind === "unavailable") return { kind: "refused", message: support.reason };
  const { getDisplayMedia, cropTo } = port;
  if (getDisplayMedia === undefined || cropTo === undefined) {
    return { kind: "refused", message: TAB_RECORDING_UNAVAILABLE.noCrop };
  }
  let stream: MediaStream;
  try {
    stream = await getDisplayMedia(TAB_CAPTURE_OPTIONS);
  } catch (error) {
    // The person closing the prompt, or a browser that refuses it outright.
    return {
      kind: "refused",
      message:
        typeof error === "object" &&
        error !== null &&
        Reflect.get(error, "name") === "NotAllowedError"
          ? TAB_RECORDING_REFUSED.dismissed
          : TAB_RECORDING_REFUSED.failed,
    };
  }
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  const [track, ...more] = stream.getVideoTracks();
  if (track === undefined || more.length > 0 || stream.getAudioTracks().length > 0) {
    release();
    return { kind: "refused", message: TAB_RECORDING_REFUSED.notThisTab };
  }
  if (track.getSettings().displaySurface !== "browser") {
    release();
    return { kind: "refused", message: TAB_RECORDING_REFUSED.notThisTab };
  }
  return {
    kind: "captured",
    capture: {
      release,
      record: async (player, seconds) => {
        try {
          await cropTo(track, player);
        } catch {
          release();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.notThisTab };
        }
        // Sharing stopped from the browser's own bar before recording began.
        if (track.readyState === "ended") {
          release();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.dismissed };
        }
        const recording = recordDesignStream(stream, seconds);
        if (recording === undefined) {
          release();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.failed };
        }
        // The browser's own Stop sharing ends the recording as Stop recording does.
        track.addEventListener("ended", recording.stop, { once: true });
        return { kind: "recording", recording };
      },
    },
  };
}

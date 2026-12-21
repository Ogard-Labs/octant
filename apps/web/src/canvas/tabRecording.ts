import { designRecordingFormat, recordDesignStream, type DesignRecording } from "./designRecording";

/**
 * Recording a player in this tab: Play, or a design run in a browser frame.
 *
 * A browser draws a running frame in a sandbox whose pixels this window
 * cannot read. The browser's own tab capture can, once the person allows it:
 * Record opens the browser's share prompt, which offers this tab first, and
 * nothing is recorded until the person picks it. The capture is then checked
 * to be this tab and limited to the player. Element Capture, where the
 * browser has it, records the player and what it draws alone, leaving out
 * anything painted over it; elsewhere Region Capture crops to the player's
 * box, and what Octant draws over that box can appear too. Either limit takes
 * only on a capture of the tab that holds the player, so it is also the proof
 * the person chose this tab. The runtime's media recorder records what the
 * limit leaves, video alone, and the file is saved on this computer and sent
 * nowhere.
 *
 * Only a browser that can limit a capture to the player offers it; elsewhere
 * there is no Record, and a line says why in its place. In the desktop app
 * the window's session answers the prompt itself, granting the window's own
 * page alone, as video, on the press.
 */

/** What this window offers for recording a tab, each absent where the browser has none. */
export interface TabCapturePort {
  /** The browser's share prompt. */
  readonly getDisplayMedia?: (options: TabCaptureOptions) => Promise<MediaStream>;
  /**
   * Element Capture: limits a capture to an element of this tab and what it
   * draws, leaving out anything painted over it. It rejects for a capture of
   * anything but the tab that holds the element.
   */
  readonly restrictTo?: (track: MediaStreamTrack, element: Element) => Promise<void>;
  /**
   * Region Capture: crops a capture to an element's box in this tab. It
   * rejects for a capture of anything but the tab that holds the element.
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

/**
 * Marks the element a recording is limited to while it records. Element
 * Capture records an element only while it forms its own flat stacking
 * context, which the player's style gives an element with this mark.
 */
export const TAB_RECORDING_TARGET = "data-octant-recording-target";

/**
 * A limit the browser applies to a track through a target it makes from an
 * element (`RestrictionTarget` with `restrictTo`, `CropTarget` with
 * `cropTo`), or undefined where the browser has neither.
 */
function elementLimit(
  targetName: "RestrictionTarget" | "CropTarget",
  method: "restrictTo" | "cropTo",
): ((track: MediaStreamTrack, element: Element) => Promise<void>) | undefined {
  const target: unknown = Reflect.get(globalThis, targetName);
  const fromElement: unknown =
    typeof target === "function" ? Reflect.get(target, "fromElement") : undefined;
  if (typeof fromElement !== "function") return undefined;
  return async (track, element) => {
    const apply: unknown = Reflect.get(track, method);
    if (typeof apply !== "function") throw new TypeError("This capture cannot be limited.");
    const made: unknown = await Reflect.apply(fromElement, target, [element]);
    await Reflect.apply(apply, track, [made]);
  };
}

/** This window's own share prompt, limits, and recorder. */
export function browserTabCapture(): TabCapturePort {
  const mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const restrictTo = elementLimit("RestrictionTarget", "restrictTo");
  const cropTo = elementLimit("CropTarget", "cropTo");
  return {
    ...(typeof mediaDevices?.getDisplayMedia === "function"
      ? {
          getDisplayMedia: (options: TabCaptureOptions) => mediaDevices.getDisplayMedia(options),
        }
      : {}),
    ...(restrictTo === undefined ? {} : { restrictTo }),
    ...(cropTo === undefined ? {} : { cropTo }),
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
  if (port.restrictTo === undefined && port.cropTo === undefined) {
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
  closed: "Nothing was recorded: the player closed.",
} as const;

/**
 * How a recording is limited to the player: to the element and what it draws
 * (Element Capture), or to its box on the page (Region Capture).
 */
export type TabRecordingLimit = "element" | "region";

export type TabRecordingStart =
  | {
      readonly kind: "recording";
      readonly recording: DesignRecording;
      readonly limit: TabRecordingLimit;
    }
  | { readonly kind: "refused"; readonly message: string };

/** A capture of this tab, held until it records or is let go. */
export interface TabCapture {
  /**
   * Limits the capture to `player` and records it for `seconds`, or until
   * stopped; refused, and let go, when the capture is not of this tab, or
   * when the player is gone (or `stillWanted` says no) once the limit took.
   */
  readonly record: (
    player: Element,
    seconds: number,
    stillWanted?: () => boolean,
  ) => Promise<TabRecordingStart>;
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
  const { getDisplayMedia, restrictTo, cropTo } = port;
  if (getDisplayMedia === undefined || (restrictTo === undefined && cropTo === undefined)) {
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
  // Element Capture first, where the browser has it; the crop where it has
  // only that, or where the element limit does not take.
  const limitTo = async (player: Element): Promise<TabRecordingLimit | undefined> => {
    if (restrictTo !== undefined) {
      try {
        await restrictTo(track, player);
        return "element";
      } catch {
        // The crop below answers for this tab, or refuses another one.
      }
    }
    if (cropTo === undefined) return undefined;
    try {
      await cropTo(track, player);
      return "region";
    } catch {
      return undefined;
    }
  };
  return {
    kind: "captured",
    capture: {
      release,
      record: async (player, seconds, stillWanted) => {
        player.setAttribute(TAB_RECORDING_TARGET, "");
        const letGo = () => {
          player.removeAttribute(TAB_RECORDING_TARGET);
          release();
        };
        const limit = await limitTo(player);
        if (limit === undefined) {
          letGo();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.notThisTab };
        }
        // The player closed while the limit was applied: nothing is recorded.
        if (!player.isConnected || stillWanted?.() === false) {
          letGo();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.closed };
        }
        // Sharing stopped from the browser's own bar before recording began.
        if (track.readyState === "ended") {
          letGo();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.dismissed };
        }
        const recording = recordDesignStream(stream, seconds);
        if (recording === undefined) {
          letGo();
          return { kind: "refused", message: TAB_RECORDING_REFUSED.failed };
        }
        // The browser's own Stop sharing ends the recording as Stop recording does.
        track.addEventListener("ended", recording.stop, { once: true });
        const unmark = () => player.removeAttribute(TAB_RECORDING_TARGET);
        void recording.outcome.then(unmark, unmark);
        return { kind: "recording", recording, limit };
      },
    },
  };
}

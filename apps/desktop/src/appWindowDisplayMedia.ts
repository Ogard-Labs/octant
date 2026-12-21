/**
 * Recording Play, or a design that runs in this window, uses the window's
 * own tab capture: the renderer asks for the display, crops what it gets to
 * the player, and records that. The app window's session answers the ask,
 * and grants one picture alone: the asking window's own page, as video, on
 * the person's press. A frame inside the page, a page that is not Octant's
 * own, an ask made without a press, and any ask for sound are refused, and
 * the system picker is never shown, so no other window or screen can be
 * chosen. Everything a refusal leaves out is refused whole: the page gets
 * no stream at all.
 */

/** The frame that asked, as the session hands it over. */
export interface AppWindowDisplayMediaFrame {
  /** The frame this one sits in: `null` for the window's own page. */
  readonly parent: unknown;
  readonly url: string;
}

/** A display-media ask, as the session hands it over. */
export interface AppWindowDisplayMediaRequest<Frame extends AppWindowDisplayMediaFrame> {
  /** `null` once the frame has navigated away or gone. */
  readonly frame: Frame | null;
  readonly videoRequested: boolean;
  readonly audioRequested: boolean;
  readonly userGesture: boolean;
}

export type AppWindowDisplayMediaRefusal =
  | "no-press"
  | "sound"
  | "no-video"
  | "gone"
  | "inner-frame"
  | "not-an-app-window";

export type AppWindowDisplayMediaDecision<Frame> =
  | { readonly kind: "grant"; readonly frame: Frame }
  | { readonly kind: "refuse"; readonly reason: AppWindowDisplayMediaRefusal };

/**
 * Whether the session grants an ask, and the one frame it may capture.
 * `isAppWindowPage` answers whether a top-level frame is an Octant app
 * window's own page.
 */
export function decideAppWindowDisplayMedia<Frame extends AppWindowDisplayMediaFrame>(
  request: AppWindowDisplayMediaRequest<Frame>,
  isAppWindowPage: (frame: Frame) => boolean,
): AppWindowDisplayMediaDecision<Frame> {
  if (!request.userGesture) return { kind: "refuse", reason: "no-press" };
  if (request.audioRequested) return { kind: "refuse", reason: "sound" };
  if (!request.videoRequested) return { kind: "refuse", reason: "no-video" };
  const frame = request.frame;
  if (frame === null) return { kind: "refuse", reason: "gone" };
  if (frame.parent !== null) return { kind: "refuse", reason: "inner-frame" };
  if (!isAppWindowPage(frame)) return { kind: "refuse", reason: "not-an-app-window" };
  return { kind: "grant", frame };
}

/**
 * The session's handler: the asking frame as video when the ask is granted,
 * and no stream when it is refused.
 */
export function appWindowDisplayMediaHandler<Frame extends AppWindowDisplayMediaFrame>(
  isAppWindowPage: (frame: Frame) => boolean,
): (
  request: AppWindowDisplayMediaRequest<Frame>,
  callback: (streams: { readonly video?: Frame }) => void,
) => void {
  return (request, callback) => {
    const decision = decideAppWindowDisplayMedia(request, isAppWindowPage);
    callback(decision.kind === "grant" ? { video: decision.frame } : {});
  };
}

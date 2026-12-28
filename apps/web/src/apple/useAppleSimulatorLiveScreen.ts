import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { AppleScreenStreamRequest } from "@octant/contracts/apple-toolchain-rpc";
import { useCallback, useEffect, useRef, useState } from "react";
import { pictureIsTurned, screenFacing } from "../device/deviceModel";

export type AppleSimulatorLiveScreen =
  /** Not asked for: the frame is not live, or this client cannot attach one. */
  | { readonly status: "off" }
  | { readonly status: "connecting" }
  | {
      readonly status: "live";
      /** The device's screen in pixels; a tap is a point in this space. */
      readonly screen: { readonly width: number; readonly height: number };
      /** Give the canvas that should show the screen; frames are painted onto it. */
      readonly attach: (canvas: HTMLCanvasElement | null) => void;
      /** The canvas shows the frame turned a quarter clockwise; see `pictureIsTurned`. */
      readonly turned?: boolean;
    }
  /** The host has no live view right now; the captured still is what there is. */
  | { readonly status: "unavailable"; readonly message: string };

interface DecodedFrame {
  readonly width: number;
  readonly height: number;
  close(): void;
}

const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000] as const;
/** A view that lasted this long was working; one that ended sooner was not. */
const HEALTHY_VIEW_MS = 10_000;
/**
 * Every view opens with a picture of the screen as it is. One that has shown
 * none by now will not: a still screen sends nothing more, so the wait would
 * never end and the pane would say "connecting" for good.
 */
const FIRST_PICTURE_MS = 5_000;
/**
 * A Simulator that folds lights another screen, and its frames change size with
 * it. The wait lets the host read the new screen before the view is asked for
 * again.
 */
const NEW_SCREEN_MS = 300;

/**
 * Watches a booted Simulator's screen for as long as the pane shows it. The
 * host sends a frame only when the screen changes, so a still device costs
 * nothing; leaving the pane aborts the request, which stops the stream at its
 * source. A view that ends on its own is retried a few times — a helper is
 * restarted on demand — and then reported unavailable so the still can show.
 */
export function useAppleSimulatorLiveScreen(options: {
  readonly client: AppleToolchainClient;
  readonly request?: AppleScreenStreamRequest;
  readonly enabled: boolean;
  /** Raising it gives up the current view and asks for a fresh one: Reconnect. */
  readonly attempt?: number;
  /**
   * Which way the host says the Simulator sits. The frames stay portrait-sized
   * after it turns, so a landscape Simulator is drawn turned to match.
   */
  readonly orientation?: "portrait" | "landscape";
  /** Replaceable where `createImageBitmap` does not exist. */
  readonly decode?: (jpeg: Uint8Array) => Promise<DecodedFrame>;
}): AppleSimulatorLiveScreen {
  const { attempt = 0, client, enabled, request } = options;
  const decode = options.decode ?? decodeJpeg;
  // The host's runtime snapshot says which way a Simulator was turned by a
  // rotate; a view that began on one already turned says so itself, and the
  // snapshot is not polled to learn it.
  const [started, setStarted] = useState<"portrait" | "landscape">();
  const startedRef = useRef<"portrait" | "landscape" | undefined>(undefined);
  const orientationRef = useRef(options.orientation);
  orientationRef.current = options.orientation;
  const orientationNow = () => orientationRef.current ?? startedRef.current;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef<{ readonly key: string; readonly frame: DecodedFrame } | undefined>(
    undefined,
  );
  // What is known is known about one request. The state carries that request's
  // key, and a render for any other request reads as not yet connected: an
  // effect only runs after the render, and until it does the previous device's
  // picture and size would sit under the new device's name and input.
  const [known, setKnown] = useState<{
    readonly key: string | undefined;
    readonly state:
      | { readonly status: "off" | "connecting" }
      | {
          readonly status: "live";
          readonly screen: { readonly width: number; readonly height: number };
        }
      | { readonly status: "unavailable"; readonly message: string };
  }>({ key: undefined, state: { status: "off" } });
  const requestKey = request === undefined ? undefined : JSON.stringify(request);
  const requestKeyRef = useRef(requestKey);
  requestKeyRef.current = requestKey;

  const attach = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    const latest = latestRef.current;
    if (canvas !== null && latest !== undefined && latest.key === requestKeyRef.current) {
      paint(canvas, latest.frame, orientationNow());
    }
  }, []);

  // The host learns a turn after the last frame was drawn, and a still screen
  // sends no more: redraw the picture it has.
  useEffect(() => {
    const latest = latestRef.current;
    if (
      canvasRef.current !== null &&
      latest !== undefined &&
      latest.key === requestKeyRef.current
    ) {
      paint(canvasRef.current, latest.frame, options.orientation ?? started);
    }
  }, [options.orientation, started]);

  useEffect(() => {
    if (!enabled || request === undefined || requestKey === undefined) {
      setKnown({ key: requestKey, state: { status: "off" } });
      return;
    }
    const key = requestKey;
    const setState = (state: (typeof known)["state"]) => setKnown({ key, state });
    const controller = new AbortController();
    const signal = controller.signal;
    setState({ status: "connecting" });
    void (async () => {
      let failures = 0;
      let everLive = false;
      let stopped = "The live Simulator view stopped.";
      while (!signal.aborted) {
        // One view can be given up without leaving the pane.
        const view = new AbortController();
        const endView = () => view.abort();
        signal.addEventListener("abort", endView, { once: true });
        const watch = await client.watchScreen(request, view.signal);
        if (signal.aborted) return;
        let painted = false;
        let shown: { readonly width: number; readonly height: number } | undefined;
        let firstFrame: { readonly width: number; readonly height: number } | undefined;
        let otherScreen = false;
        const startedAt = Date.now();
        if (watch.status === "failed") {
          // On the first request a refusal is the host's answer — no desktop
          // app, not booted — and the still shows at once. After a view has
          // been up it is more often a helper being restarted, so it counts as
          // one attempt and the back-off below goes on.
          if (!everLive) {
            setState({ status: "unavailable", message: watch.message });
            return;
          }
          stopped = watch.message;
        } else {
          startedRef.current = watch.orientation;
          setStarted(watch.orientation);
          const noPicture = setTimeout(() => {
            stopped = "The live Simulator view showed no picture.";
            endView();
          }, FIRST_PICTURE_MS);
          const givenUp = new Promise<undefined>((resolve) => {
            view.signal.addEventListener("abort", () => resolve(undefined), { once: true });
          });
          try {
            for await (const jpeg of watch.frames) {
              if (view.signal.aborted) break;
              // Decoding takes time and need not finish. The view may be given
              // up meanwhile — the pane moved to another thread or Simulator, or
              // no first picture came in time — and a picture of it must not be
              // drawn on the new pane's canvas, set the size its taps are
              // measured by, or mark an abandoned view live.
              const decoding = decode(jpeg);
              let frame: DecodedFrame | undefined;
              try {
                frame = await Promise.race([decoding, givenUp]);
              } catch {
                continue;
              }
              if (frame === undefined) {
                void decoding.then(
                  (tooLate) => tooLate.close(),
                  () => undefined,
                );
                break;
              }
              if (view.signal.aborted) {
                frame.close();
                break;
              }
              // The size a view opened with is the size its taps are measured
              // by. A frame of another screen's size means that is over.
              if (firstFrame !== undefined && !sameScreen(firstFrame, frame)) {
                frame.close();
                otherScreen = true;
                endView();
                break;
              }
              firstFrame ??= { width: frame.width, height: frame.height };
              latestRef.current?.frame.close();
              latestRef.current = { key, frame };
              if (canvasRef.current !== null) paint(canvasRef.current, frame, orientationNow());
              const facing = screenFacing(shown ?? watch.screen, frame);
              if (!painted || facing !== shown) {
                painted = true;
                everLive = true;
                shown = facing;
                clearTimeout(noPicture);
                setState({ status: "live", screen: facing });
              }
            }
          } finally {
            clearTimeout(noPicture);
          }
        }
        signal.removeEventListener("abort", endView);
        // Whatever ended the frames, this view's request is over at its source.
        endView();
        if (signal.aborted) return;
        if (otherScreen) {
          setState({ status: "connecting" });
          await new Promise((resolve) => setTimeout(resolve, NEW_SCREEN_MS));
          continue;
        }
        // Every view sends a first frame, so a first frame proves nothing: a
        // helper that dies right after it would be asked for again forever.
        // Only a view that stayed up earns a fresh count.
        if (Date.now() - startedAt >= HEALTHY_VIEW_MS) failures = 0;
        const delay = RECONNECT_DELAYS_MS[failures];
        if (delay === undefined) {
          setState({ status: "unavailable", message: stopped });
          return;
        }
        failures += 1;
        setState({ status: "connecting" });
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    })();
    return () => {
      controller.abort();
      latestRef.current?.frame.close();
      latestRef.current = undefined;
      startedRef.current = undefined;
      setStarted(undefined);
    };
    // `requestKey` stands in for `request`: callers rebuild the object each render.
  }, [attempt, client, decode, enabled, requestKey]);

  const state: (typeof known)["state"] =
    known.key === requestKey
      ? known.state
      : { status: enabled && request !== undefined ? "connecting" : "off" };
  return state.status === "live"
    ? {
        ...state,
        attach,
        turned: pictureIsTurned(options.orientation ?? started, state.screen),
      }
    : state;
}

/** Whether two frames are of one screen, which may have turned between them. */
function sameScreen(
  first: { readonly width: number; readonly height: number },
  next: { readonly width: number; readonly height: number },
): boolean {
  return (
    (first.width === next.width && first.height === next.height) ||
    (first.width === next.height && first.height === next.width)
  );
}

async function decodeJpeg(jpeg: Uint8Array): Promise<DecodedFrame> {
  return createImageBitmap(new Blob([jpeg.slice()], { type: "image/jpeg" }));
}

function paint(
  canvas: HTMLCanvasElement,
  frame: DecodedFrame,
  orientation: "portrait" | "landscape" | undefined,
): void {
  const turned = pictureIsTurned(orientation, frame);
  const width = turned ? frame.height : frame.width;
  const height = turned ? frame.width : frame.height;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  // The decoder's result is an ImageBitmap outside tests; a stand-in has no pixels to draw.
  if (typeof ImageBitmap === "undefined" || !(frame instanceof ImageBitmap)) return;
  const context = canvas.getContext("2d");
  if (context === null) return;
  // A quarter turn clockwise: the frame's top edge ends up on the right.
  if (turned) context.setTransform(0, 1, -1, 0, width, 0);
  else context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(frame, 0, 0);
}

import "../styles/device.css";
import { useEffect, useRef, type FocusEventHandler } from "react";
import {
  devicePointAt,
  gestureFrom,
  hasMoved,
  HOLD_AFTER_MS,
  HOLD_MS,
  keyIntentFor,
  PINCH_MS,
  pinchScaleFrom,
  type PointerSample,
} from "../apple/simulatorGestures";
import type { DeviceInputIntent, EnqueueDeviceInput } from "./deviceInput";

const WHEEL_DOM_DELTA_LINE = 1;
const WHEEL_DOM_DELTA_PAGE = 2;
const WHEEL_LINE_PX = 16;
// Above simulatorGestures's 10px tap slop so accumulated trackpad ticks always yield a swipe.
const WHEEL_SWIPE_MIN_PX = 12;
const WHEEL_SWIPE_THROTTLE_MS = 140;
const WHEEL_IDLE_RESET_MS = 300;
// A trackpad pinch has no end event; it is over once its wheel events stop.
const PINCH_IDLE_MS = 160;

/**
 * A device's streamed screen as one control: press and release become a tap or
 * a swipe, a press that rests becomes a hold, a trackpad pinch becomes one on
 * the device, and keys typed while it has focus go to the device.
 *
 * It is the drawn screen and nothing else, so a point is measured against the
 * picture. It is not disabled while an action runs — a disabled control drops
 * focus and with it the keys being typed.
 */
export function StreamedScreen(props: {
  readonly label: string;
  readonly pictureLabel: string;
  readonly screen: { readonly width: number; readonly height: number };
  /** The drawn picture is the frame turned a quarter clockwise. */
  readonly turned?: boolean;
  readonly attach: (canvas: HTMLCanvasElement | null) => void;
  readonly active: boolean;
  readonly enqueue: EnqueueDeviceInput;
  /** The host holds a finger down on this device; without it a long press is a tap. */
  readonly canHold?: boolean;
  /** The host pinches on this device; without it a trackpad pinch scrolls. */
  readonly canPinch?: boolean;
  readonly describedBy?: string;
  readonly onFocus?: FocusEventHandler<HTMLButtonElement>;
  readonly onBlur?: FocusEventHandler<HTMLButtonElement>;
  /** Where a press began on the drawn screen, in window coordinates. */
  readonly onPress?: (point: { readonly x: number; readonly y: number }) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pressRef = useRef<(PointerSample & { readonly pointerId: number }) | undefined>(undefined);
  const holdRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pinchRef = useRef<
    | {
        readonly x: number;
        readonly y: number;
        delta: number;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined
  >(undefined);
  const wheelRef = useRef<{
    dx: number;
    dy: number;
    lastEventAt: number | undefined;
    lastSwipeAt: number | undefined;
  }>({ dx: 0, dy: 0, lastEventAt: undefined, lastSwipeAt: undefined });
  const { active, attach, enqueue } = props;
  const canPinch = active && props.canPinch === true;
  const stopHold = () => {
    if (holdRef.current !== undefined) clearTimeout(holdRef.current);
    holdRef.current = undefined;
  };
  // Read when a timer fires, which can be after the render that started it.
  const latest = useRef({ active, canPinch, enqueue, screen: props.screen, turned: props.turned });
  latest.current = { active, canPinch, enqueue, screen: props.screen, turned: props.turned };
  const pointNow = (at: { readonly x: number; readonly y: number }) => {
    const canvas = canvasRef.current;
    const now = latest.current;
    if (!now.active || canvas === null) return undefined;
    return devicePointAt(at, canvas.getBoundingClientRect(), now.screen, now.turned === true);
  };
  // A pinch or a hold still under way belongs to the screen it began on.
  useEffect(
    () => () => {
      if (holdRef.current !== undefined) clearTimeout(holdRef.current);
      if (pinchRef.current !== undefined) clearTimeout(pinchRef.current.timer);
    },
    [],
  );
  // A browser zooms its page on the same wheel events a pinch arrives as, and
  // React's own wheel listener is passive and cannot stop it.
  useEffect(() => {
    const button = buttonRef.current;
    if (button === null || !canPinch) return;
    const keepPage = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };
    button.addEventListener("wheel", keepPage, { passive: false });
    return () => button.removeEventListener("wheel", keepPage);
  }, [canPinch]);
  const finishPinch = () => {
    const pinch = pinchRef.current;
    pinchRef.current = undefined;
    if (pinch === undefined || !latest.current.canPinch) return;
    const center = pointNow(pinch);
    const scale = pinchScaleFrom(pinch.delta);
    if (center === undefined || scale === undefined) return;
    latest.current.enqueue({ kind: "pinch", center, scale, durationMs: PINCH_MS }, false);
  };
  return (
    // The screen is a coordinate hit region: the button recipe's fixed height
    // and padding would distort the mapped geometry.
    /* ui-boundary-exception: specialized-editor-surface */
    <button
      aria-describedby={props.describedBy}
      aria-label={props.label}
      className="device-screen"
      disabled={!active}
      ref={buttonRef}
      onBlur={props.onBlur}
      onFocus={props.onFocus}
      onKeyDown={(event) => {
        if (!active) return;
        const intent = keyIntentFor(event);
        if (intent === undefined) return;
        event.preventDefault();
        if (intent.kind === "text") enqueue({ kind: "type-text", text: intent.text }, true);
        else enqueue({ kind: "key-press", key: intent.key }, false);
      }}
      onPointerCancel={(event) => {
        if (pressRef.current?.pointerId !== event.pointerId) return;
        pressRef.current = undefined;
        stopHold();
      }}
      onPointerDown={(event) => {
        if (!active) return;
        // Only a primary press is a finger on the device. A right-click opens
        // a menu and a second touch point is part of something else; neither
        // should reach the device as a tap.
        if (event.button !== 0 || !event.isPrimary) return;
        pressRef.current = {
          x: event.clientX,
          y: event.clientY,
          atMs: event.timeStamp,
          pointerId: event.pointerId,
        };
        props.onPress?.({ x: event.clientX, y: event.clientY });
        // Keeps the release coming here when a drag runs off the screen.
        event.currentTarget.setPointerCapture?.(event.pointerId);
        stopHold();
        if (props.canHold !== true) return;
        // Sent while the finger still rests, so the device answers a hold when
        // a person expects it to rather than after they let go.
        const at = { x: event.clientX, y: event.clientY };
        holdRef.current = setTimeout(() => {
          holdRef.current = undefined;
          pressRef.current = undefined;
          const point = pointNow(at);
          if (point === undefined) return;
          latest.current.enqueue({ kind: "long-press", point, durationMs: HOLD_MS }, false);
        }, HOLD_AFTER_MS);
      }}
      onPointerMove={(event) => {
        const down = pressRef.current;
        if (down === undefined || down.pointerId !== event.pointerId) return;
        if (hasMoved(down, { x: event.clientX, y: event.clientY })) stopHold();
      }}
      onPointerUp={(event) => {
        const down = pressRef.current;
        // Another finger lifting is not the end of this press.
        if (down === undefined || down.pointerId !== event.pointerId) return;
        pressRef.current = undefined;
        stopHold();
        const canvas = canvasRef.current;
        if (!active || canvas === null) return;
        const gesture = gestureFrom(
          down,
          { x: event.clientX, y: event.clientY, atMs: event.timeStamp },
          canvas.getBoundingClientRect(),
          props.screen,
          props.turned === true,
        );
        if (gesture !== undefined) enqueue(gesture, false);
      }}
      onWheel={(event) => {
        const wheel = wheelRef.current;
        if (!active) {
          wheel.dx = 0;
          wheel.dy = 0;
          return;
        }
        const canvas = canvasRef.current;
        if (canvas === null) return;
        const rect = canvas.getBoundingClientRect();
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          return;
        }
        const unitX =
          event.deltaMode === WHEEL_DOM_DELTA_LINE
            ? WHEEL_LINE_PX
            : event.deltaMode === WHEEL_DOM_DELTA_PAGE
              ? rect.width
              : 1;
        const unitY =
          event.deltaMode === WHEEL_DOM_DELTA_LINE
            ? WHEEL_LINE_PX
            : event.deltaMode === WHEEL_DOM_DELTA_PAGE
              ? rect.height
              : 1;
        const deltaX = event.deltaX * unitX;
        const deltaY = event.deltaY * unitY;
        if (
          !Number.isFinite(deltaX) ||
          !Number.isFinite(deltaY) ||
          (deltaX === 0 && deltaY === 0)
        ) {
          return;
        }
        if (event.ctrlKey && canPinch) {
          const pinch = pinchRef.current;
          if (pinch !== undefined) clearTimeout(pinch.timer);
          pinchRef.current = {
            x: pinch?.x ?? event.clientX,
            y: pinch?.y ?? event.clientY,
            delta: (pinch?.delta ?? 0) + deltaY,
            timer: setTimeout(finishPinch, PINCH_IDLE_MS),
          };
          return;
        }
        const now = event.timeStamp;
        if (wheel.lastEventAt !== undefined && now - wheel.lastEventAt > WHEEL_IDLE_RESET_MS) {
          wheel.dx = 0;
          wheel.dy = 0;
        }
        wheel.dx += deltaX;
        wheel.dy += deltaY;
        wheel.lastEventAt = now;
        if (Math.hypot(wheel.dx, wheel.dy) < WHEEL_SWIPE_MIN_PX) return;
        if (wheel.lastSwipeAt !== undefined && now - wheel.lastSwipeAt < WHEEL_SWIPE_THROTTLE_MS) {
          return;
        }
        const maxDelta = Math.min(rect.width, rect.height) * 0.4;
        const swipeDx = Math.max(-maxDelta, Math.min(maxDelta, -wheel.dx));
        const swipeDy = Math.max(-maxDelta, Math.min(maxDelta, -wheel.dy));
        const gesture = gestureFrom(
          { x: event.clientX, y: event.clientY, atMs: now },
          { x: event.clientX + swipeDx, y: event.clientY + swipeDy, atMs: now + 120 },
          rect,
          props.screen,
          props.turned === true,
        );
        wheel.dx = 0;
        wheel.dy = 0;
        if (gesture?.kind === "swipe") {
          wheel.lastSwipeAt = now;
          enqueue(gesture, false);
        }
      }}
      type="button"
    >
      <canvas
        aria-label={props.pictureLabel}
        ref={(canvas) => {
          canvasRef.current = canvas;
          attach(canvas);
        }}
        role="img"
      />
    </button>
  );
}

/**
 * A captured still of the device's screen. A click on it is a tap at the same
 * place on the device; there is no drag or typing on a still.
 */
export function StillScreen(props: {
  readonly label: string;
  readonly pictureLabel: string;
  readonly url: string;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly onTap?: (intent: Extract<DeviceInputIntent, { kind: "tap" }>) => void;
  readonly onPress?: (point: { readonly x: number; readonly y: number }) => void;
}) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const usable = props.active && props.onTap !== undefined && props.disabled !== true;
  return (
    // The screen is a coordinate hit region: taps translate to image pixels,
    // so the button recipe (fixed height, padding) cannot host it without
    // distorting the mapped geometry.
    /* ui-boundary-exception: specialized-editor-surface */
    <button
      aria-label={props.label}
      className="device-screen"
      disabled={!usable}
      onClick={(event) => {
        if (!usable || props.onTap === undefined) return;
        const image = imageRef.current;
        if (image === null) return;
        const rect = image.getBoundingClientRect();
        // A point is in the screenshot's own pixel space, and the rendered
        // image is CSS-scaled to the pane, so a tap is rescaled from rendered
        // pixels to the natural size. An undecoded image reports 0×0 natural
        // size; drop the tap rather than sending a point the host adapter
        // would map onto nothing.
        if (rect.width <= 0 || rect.height <= 0) return;
        if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return;
        // The hit region can be wider than the drawn screen when the pane's
        // height binds. A click there is not on the device, so it is not a tap.
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          return;
        }
        props.onPress?.({ x: event.clientX, y: event.clientY });
        const x = ((event.clientX - rect.left) / rect.width) * image.naturalWidth;
        const y = ((event.clientY - rect.top) / rect.height) * image.naturalHeight;
        props.onTap({ kind: "tap", point: { x: Math.round(x), y: Math.round(y) } });
      }}
      type="button"
    >
      <img alt={props.pictureLabel} draggable={false} ref={imageRef} src={props.url} />
    </button>
  );
}

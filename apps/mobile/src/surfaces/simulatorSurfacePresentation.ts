import type { DeviceAccessLevel, ProviderExecutionPolicy } from "@octant/contracts";
import {
  decodeAppleProjectPath,
  type AppleActionRequest,
  type AppleDiscoveryRequest,
} from "@octant/contracts/apple-toolchain";
import { decodeAppleRpcEnvelope } from "@octant/contracts/apple-toolchain-rpc";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { t } from "../language/translate";

/** A finger's position on the stage, in the stage's own points, and when it was there. */
export interface TouchSample {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** Where the device's screen is drawn inside the stage. */
export interface DrawnScreen extends Size {
  readonly left: number;
  readonly top: number;
}

type DevicePoint = { readonly x: number; readonly y: number };

export type SimulatorGesture =
  | { readonly kind: "tap"; readonly point: DevicePoint }
  | {
      readonly kind: "swipe";
      readonly from: DevicePoint;
      readonly to: DevicePoint;
      readonly durationMs: number;
    };

/** A finger that moved less than this between press and release meant a tap. */
const TAP_SLOP_POINTS = 10;
const SHORTEST_SWIPE_MS = 80;
const LONGEST_SWIPE_MS = 2_000;
/** A finger that rests this long is a hold, on the device as on the phone. */
export const HOLD_AFTER_MS = 500;
/** How long the device's finger stays down for a hold: past iOS's own threshold with room to spare. */
const HOLD_MS = 800;

/** Whether a finger has moved far enough from where it went down to be a drag. */
export function hasMoved(from: TouchSample, to: TouchSample): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= TAP_SLOP_POINTS;
}

/**
 * Where a screen of this size sits when it is fitted whole into the stage: the
 * picture keeps its shape, so a stage of another shape leaves bars on two
 * sides, and those bars are not part of the device.
 */
export function drawnScreenIn(stage: Size, screen: Size): DrawnScreen {
  if (stage.width <= 0 || stage.height <= 0 || screen.width <= 0 || screen.height <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  const scale = Math.min(stage.width / screen.width, stage.height / screen.height);
  const width = screen.width * scale;
  const height = screen.height * scale;
  return { left: (stage.width - width) / 2, top: (stage.height - height) / 2, width, height };
}

/**
 * Whether a streamed picture has to be turned a quarter clockwise to sit the
 * way the Simulator does. The host keeps streaming portrait-sized frames after
 * a Simulator turns, so a landscape Simulator arrives as a sideways portrait
 * picture; a frame that is already wide needs no turn. The desktop's pane
 * follows the same rule.
 */
export function pictureIsTurned(
  orientation: "portrait" | "landscape" | undefined,
  frame: Size,
): boolean {
  return orientation === "landscape" && frame.height > frame.width;
}

/**
 * What a press and a release on the stage mean to the device, in the device's
 * own pixels. The frames are scaled to fit the phone, so the drawn size says
 * nothing about where a point is on the device; the host takes a point in the
 * screen size it reported. A `turned` picture is the frame turned a quarter
 * clockwise, so a point on it is turned back into the frame's own space.
 */
export function simulatorGestureFrom(
  down: TouchSample,
  up: TouchSample,
  stage: Size,
  screen: Size,
  turned = false,
): SimulatorGesture | undefined {
  const drawn = drawnScreenIn(
    stage,
    turned ? { width: screen.height, height: screen.width } : screen,
  );
  if (drawn.width <= 0 || drawn.height <= 0) return undefined;
  const inside =
    down.x >= drawn.left &&
    down.x <= drawn.left + drawn.width &&
    down.y >= drawn.top &&
    down.y <= drawn.top + drawn.height;
  // A press that began in the bars beside the picture was not a touch on the device.
  if (!inside) return undefined;
  const onDevice = (sample: TouchSample): DevicePoint => {
    const across = clamp(sample.x - drawn.left, 0, drawn.width) / drawn.width;
    const down = clamp(sample.y - drawn.top, 0, drawn.height) / drawn.height;
    // A frame turned a quarter clockwise puts its top edge on the right, so
    // the frame's x runs down the picture and its y runs from the right edge.
    const [x, y] = turned ? [down, 1 - across] : [across, down];
    return { x: Math.round(x * screen.width), y: Math.round(y * screen.height) };
  };
  if (!hasMoved(down, up)) {
    return { kind: "tap", point: onDevice(down) };
  }
  return {
    kind: "swipe",
    from: onDevice(down),
    // A drag that ran off the picture ends where the finger left it.
    to: onDevice(up),
    durationMs: Math.round(clamp(up.atMs - down.atMs, SHORTEST_SWIPE_MS, LONGEST_SWIPE_MS)),
  };
}

export type SimulatorInputAccess =
  | { readonly kind: "open" }
  /** Input waits on one approval, which this phone can ask for. */
  | { readonly kind: "ask"; readonly reason: string }
  | { readonly kind: "closed"; readonly reason: string };

/**
 * Whether a tap, a swipe, typing, or Home may be sent from this phone, as the
 * host would decide it. Input rides Full access, a live grant on the
 * Simulator, or the host's word that this session acts without asking; without
 * any of them it needs an approval, and a phone that cannot ask for one sends
 * nothing. The host decides every request again; this only keeps the phone
 * from sending what the host would refuse.
 */
export function simulatorInputAccess(input: {
  readonly actsAsHostPerson: boolean;
  readonly accessLevel?: DeviceAccessLevel;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly grantLive: boolean;
  readonly canAskApproval: boolean;
  /** The host said that what this session does itself runs with no approval. */
  readonly actsWithoutAsking?: boolean;
}): SimulatorInputAccess {
  // A device its person paired at Full or at Approve and steer drives the
  // Simulator; Read only and a device only the hub introduced watch.
  if (!input.actsAsHostPerson && input.accessLevel !== "approve-and-steer") {
    return { kind: "closed", reason: t("Watching only. Using this Simulator stays on the Mac.") };
  }
  if (input.executionPolicy === "plan") {
    return {
      kind: "closed",
      reason: t("This thread has Plan access, so it cannot use the Simulator."),
    };
  }
  if (
    !decidesCodeEffectsByApproval(input.executionPolicy) ||
    input.grantLive ||
    input.actsWithoutAsking === true
  ) {
    return { kind: "open" };
  }
  if (input.canAskApproval) {
    return { kind: "ask", reason: t("Allow input to use this Simulator from here.") };
  }
  return { kind: "closed", reason: t("Input needs Full access, or an approval on the computer.") };
}

/** The line above the screen while input is open. */
export const SIMULATOR_INPUT_NOTE = t(
  "Tap or swipe on the screen to use it. Building and booting stay on the Mac.",
);

/**
 * Which booted Simulator the view shows: the one the person chose, then the
 * one an agent asked to show, then the only one running. With several running
 * and nobody saying which, the view asks rather than streaming one that may
 * belong to another task.
 */
export function shownSimulatorId(input: {
  readonly simulators: ReadonlyArray<{ readonly simulatorId: string; readonly state: string }>;
  readonly chosen?: string;
  readonly requested?: string;
}): string | undefined {
  const booted = input.simulators
    .filter((simulator) => simulator.state === "booted")
    .map((simulator) => String(simulator.simulatorId));
  if (input.chosen !== undefined && booted.includes(input.chosen)) return input.chosen;
  if (input.requested !== undefined && booted.includes(input.requested)) return input.requested;
  return booted.length === 1 ? booted[0] : undefined;
}

const APPLE_PROJECT_SUFFIXES = [".xcworkspace", ".xcodeproj"] as const;

/**
 * The Xcode workspace or project at the root of the checkout, as the host
 * listed it. A workspace wins over a project beside it, since it is what
 * holds that project and its dependencies together.
 */
export function appleProjectAtRoot(
  entries: ReadonlyArray<{ readonly path: string; readonly kind: string }>,
): string | undefined {
  for (const suffix of APPLE_PROJECT_SUFFIXES) {
    for (const entry of entries) {
      if (entry.path.includes("/") || !entry.path.endsWith(suffix)) continue;
      try {
        return String(decodeAppleProjectPath(entry.path));
      } catch {
        // A name the contract refuses is not a project the host would discover.
      }
    }
  }
  return undefined;
}

/**
 * The width and height a JPEG names in its frame header. The host's frames
 * can face another way than the screen size it reported at the start, and a
 * touch is measured against the picture actually drawn.
 */
export function jpegSize(bytes: Uint8Array): Size | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Start-of-frame markers; 0xc4, 0xc8, and 0xcc share the range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0);
      const width = ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0);
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    at += 2 + (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
  }
  return undefined;
}

/**
 * The device's screen size turned to face the way the drawn frame does. A
 * screen size read when the view began stays as it was after the device turns.
 */
export function screenFacing(screen: Size, frame: Size | undefined): Size {
  if (frame === undefined || screen.width > screen.height === frame.width > frame.height) {
    return screen;
  }
  return { width: screen.height, height: screen.width };
}

export function jpegDataUrl(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.byteLength; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/** What a person on the phone can ask of a Simulator. */
export type SimulatorInputIntent =
  | { readonly kind: "open-input" }
  | { readonly kind: "tap"; readonly point: DevicePoint }
  | {
      readonly kind: "swipe";
      readonly from: DevicePoint;
      readonly to: DevicePoint;
      readonly durationMs: number;
    }
  | { readonly kind: "long-press"; readonly point: DevicePoint }
  | { readonly kind: "type-text"; readonly text: string }
  | { readonly kind: "key-press"; readonly key: string };

/** The fields every request about one thread's Simulators names. */
export interface SimulatorThreadScope {
  readonly authority: AppleActionRequest["authority"];
  readonly threadId: AppleActionRequest["threadId"];
  readonly checkoutId: AppleActionRequest["checkoutId"];
}

/**
 * The action request for one input on one Simulator, decoded against the
 * contract so the phone never sends a request the host would read as
 * malformed. The actor is the same one a window's pane names; the host knows
 * which session sent it.
 */
export function simulatorActionRequest(input: {
  readonly scope: SimulatorThreadScope;
  readonly simulatorId: string;
  readonly intent: SimulatorInputIntent;
  readonly actionId: string;
  readonly correlationId: string;
  readonly approvalId?: string;
}): AppleActionRequest {
  const intent = input.intent;
  const fields = {
    actionId: input.actionId,
    correlationId: input.correlationId,
    authority: input.scope.authority,
    threadId: input.scope.threadId,
    checkoutId: input.scope.checkoutId,
    simulatorId: input.simulatorId,
    requestedBy: { kind: "local-user", actorId: LOCAL_PERSON_ACTOR_ID },
    timeoutMs: 30_000,
    approval:
      input.approvalId === undefined
        ? { kind: "not-required" }
        : { kind: "approved", approvalId: input.approvalId },
    ...(intent.kind === "open-input" ? { kind: "open-input" } : {}),
    ...(intent.kind === "tap" ? { kind: "tap", point: intent.point } : {}),
    ...(intent.kind === "long-press"
      ? { kind: "long-press", point: intent.point, durationMs: HOLD_MS }
      : {}),
    ...(intent.kind === "swipe"
      ? {
          kind: "swipe",
          point: intent.from,
          toPoint: intent.to,
          durationMs: intent.durationMs,
        }
      : {}),
    ...(intent.kind === "type-text" ? { kind: "type-text", text: intent.text } : {}),
    ...(intent.kind === "key-press" ? { kind: "key-press", key: intent.key } : {}),
  };
  const envelope = decodeAppleRpcEnvelope({ kind: "apple-action-request", request: fields });
  if (envelope.kind !== "apple-action-request")
    throw new Error("Simulator request did not decode.");
  return envelope.request;
}

/** The discovery request that names the thread's project, so the host lists its Simulators. */
export function simulatorDiscoveryRequest(input: {
  readonly scope: SimulatorThreadScope;
  readonly projectPath: string;
  readonly actionId: string;
  readonly correlationId: string;
}): AppleDiscoveryRequest {
  const envelope = decodeAppleRpcEnvelope({
    kind: "apple-discovery-request",
    request: {
      actionId: input.actionId,
      correlationId: input.correlationId,
      authority: input.scope.authority,
      threadId: input.scope.threadId,
      checkoutId: input.scope.checkoutId,
      projectPath: input.projectPath,
    },
  });
  if (envelope.kind !== "apple-discovery-request") {
    throw new Error("Simulator discovery request did not decode.");
  }
  return envelope.request;
}

/** The actor a window's Simulator pane names for its person. */
const LOCAL_PERSON_ACTOR_ID = "00000000-0000-4000-8000-000000000002";

/** The most text one type-text request carries. */
export const MAX_SIMULATOR_TEXT_LENGTH = 4_096;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

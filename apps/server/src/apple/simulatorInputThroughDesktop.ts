import type { SimulatorDeviceInput } from "@octant/contracts/simulator-device";
import type {
  AppleProcessResult,
  AppleToolchainServiceOptions,
  SimulatorInputRequest,
} from "./appleToolchainService";
import type { DesktopSimulatorDevicePort } from "./desktopSimulatorDevicePort";

type InjectSimulatorInput = NonNullable<AppleToolchainServiceOptions["injectSimulatorInput"]>;

/**
 * Simulator input delivered by the desktop's native device helper. The result
 * is shaped like a host process so workbench evidence names a refusal the same
 * way it names a failed `simctl` call, and a desktop that cannot be reached
 * reads as unavailable rather than failed.
 */
export function simulatorInputThroughDesktop(
  desktop: Pick<DesktopSimulatorDevicePort, "deliver">,
): InjectSimulatorInput {
  return async (request, _context, timeoutMs, signal) => {
    const input = simulatorDeviceInput(request, timeoutMs);
    if (input.kind === "unavailable") return unavailable(input.message);
    try {
      const result = await desktop.deliver(input.input, signal);
      // A describe-ui returns its structured elements as JSON; a rotate says
      // which way the Simulator sits now.
      if (result.kind === "delivered") {
        if (result.ui !== undefined) return exited(0, "", JSON.stringify(result.ui));
        return exited(0, "", result.orientation ?? "");
      }
      return result.kind === "refused"
        ? exited(1, `${result.reason}: ${result.message}`)
        : unavailable(`${result.reason}: ${result.message}`);
    } catch {
      return unavailable(
        "Octant's desktop app could not be reached; Simulator input needs the desktop app.",
      );
    }
  };
}

export function simulatorDeviceInput(
  request: SimulatorInputRequest,
  timeoutMs: number,
):
  | { readonly kind: "input"; readonly input: SimulatorDeviceInput }
  | { readonly kind: "unavailable"; readonly message: string } {
  if (request.simulatorId === undefined) {
    return { kind: "unavailable", message: "Simulator input names no destination." };
  }
  // A Simulator's identifier is its device UDID; `simctl` is already given it.
  const destination = { udid: String(request.simulatorId), budgetMs: timeoutMs };
  if (request.kind === "describe-ui") {
    return {
      kind: "input",
      input: {
        kind: "describe-ui",
        ...destination,
        ...(request.feedback ? { feedback: true } : {}),
      },
    };
  }
  if (request.kind === "type-text" && request.text !== undefined) {
    return { kind: "input", input: { kind: "type-text", ...destination, text: request.text } };
  }
  if (request.kind === "repair-input") {
    return { kind: "input", input: { kind: "repair-input", ...destination } };
  }
  if (request.kind === "rotate") {
    return {
      kind: "input",
      input: {
        kind: "rotate",
        ...destination,
        ...(request.orientation === undefined ? {} : { orientation: request.orientation }),
      },
    };
  }
  if (request.kind === "key-press" && request.key !== undefined) {
    return { kind: "input", input: { kind: "key-press", ...destination, key: request.key } };
  }
  if (request.kind === "swipe" && request.point !== undefined && request.toPoint !== undefined) {
    const ends = [request.point, request.toPoint];
    if (ends.some((end) => end.x < 0 || end.y < 0)) {
      return { kind: "unavailable", message: "The swipe leaves the captured screen." };
    }
    return {
      kind: "input",
      input: {
        kind: "swipe",
        ...destination,
        from: { x: request.point.x, y: request.point.y },
        to: { x: request.toPoint.x, y: request.toPoint.y },
        // The pace of a finger flicking a list; slower reads as a drag.
        durationMs: request.durationMs ?? 250,
      },
    };
  }
  // A named element comes first. A tap that names one and also carries a point
  // asked for the element; tapping the point would record a tap on the element
  // while something else received it. Element targets are resolved through
  // `describe-ui` in `AppleToolchainService` before reaching the helper.
  if (request.kind === "tap" && request.target !== undefined) {
    return {
      kind: "unavailable",
      message:
        "The device helper taps a point on a captured screen; resolve an element target through describe-ui before delivery.",
    };
  }
  if (request.kind === "tap" && request.point !== undefined) {
    if (request.point.x < 0 || request.point.y < 0) {
      return { kind: "unavailable", message: "The tap point is off the captured screen." };
    }
    return {
      kind: "input",
      input: { kind: "tap", ...destination, point: { x: request.point.x, y: request.point.y } },
    };
  }
  return { kind: "unavailable", message: "Simulator input request is incomplete." };
}

function exited(exitCode: number, stderr: string, stdout = ""): AppleProcessResult {
  return {
    termination: "exited",
    exitCode,
    stdout: new TextEncoder().encode(stdout),
    stderr: new TextEncoder().encode(stderr),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

function unavailable(message: string): AppleProcessResult {
  return {
    termination: "unavailable",
    exitCode: null,
    stdout: new Uint8Array(),
    stderr: new TextEncoder().encode(message),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

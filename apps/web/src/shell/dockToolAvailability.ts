import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { ShipPlan, ShipTarget, ThreadPlan } from "@octant/contracts";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/**
 * Whether the dock may offer Plan: a current artifact, not a withdrawn or
 * empty proposal form.
 */
export function isCurrentPlanArtifact(plan: ThreadPlan | null | undefined): boolean {
  return plan != null && plan.status !== "withdrawn";
}

/**
 * Whether Delivery may appear: an enabled target, or a plan the host already
 * asked the reader to approve.
 */
export function hasActionableDelivery(input: {
  readonly targets: ReadonlyArray<Pick<ShipTarget, "enabled">>;
  readonly plan?: ShipPlan;
}): boolean {
  return input.plan !== undefined || input.targets.some((target) => target.enabled);
}

/**
 * A Canvas the dock can open in place. Unauthorized or failed cards are not
 * documents this thread can address.
 */
export function isAuthorizedCanvasDocument(
  card: Pick<CanvasThreadReferenceCard, "status">,
): boolean {
  return card.status !== "unauthorized" && card.status !== "invalid" && card.status !== "failed";
}

export interface DockToolCapabilities {
  readonly hasPlanArtifact: boolean | "unknown";
  readonly hasDelivery: boolean | "unknown";
  readonly hasCanvasDocument: boolean | "unknown";
  /** A turn wrote a Markdown or text document this thread can show. */
  readonly hasWrittenDocument: boolean;
  readonly hasAppleSimulator: boolean;
  readonly hasChildRuns: boolean | "unknown";
  readonly addAgentInvoked: boolean;
  /** An existing text, folder or checkout thread, including one with zero children. */
  readonly hasExistingThread: boolean;
  /** Whether Navigator is available on this host and may be added as a thread dock tab. */
  readonly hasNavigator?: boolean;
  /**
   * The thread is a checkout thread in a Project on one of the person's servers.
   * Absent for every other thread.
   */
  readonly serverCheckout?: boolean;
  /**
   * The thread is a folder thread in a Project on one of the person's servers.
   * Absent for every other thread.
   */
  readonly serverWork?: boolean;
  /** The active thread is a text thread (no bound Project folder). */
  readonly folderlessMode?: boolean;
  /** A cited file was opened in this thread during this session. */
  readonly hasCitedFile?: boolean;
}

/**
 * The tools a thread in a server Project keeps: Files and Tests read and run
 * on its server, and Review's changes and history are read by Git there.
 * Every other tool reads or acts on a folder, a browser, a device, or a
 * desktop of this host, which the host refuses for such a thread, so the dock
 * does not offer them.
 */
const SERVER_CHECKOUT_TOOLS: ReadonlySet<RightUtilityDockSurfaceId> = new Set([
  "side-chat",
  "navigator",
  "document",
  "artifacts",
  "plan",
  "tasks",
  "decisions",
  "agents",
  "terminal",
  "files",
  "tests",
  "review",
  "vitals",
]);

/**
 * Work Files lists metadata on the server. Other root-backed Work tools
 * still act on this host and have no server form.
 */
const SERVER_WORK_TOOLS: ReadonlySet<RightUtilityDockSurfaceId> = new Set([
  "files",
  "side-chat",
  "navigator",
  "document",
  "artifacts",
  "plan",
  "tasks",
  "decisions",
  "agents",
  "vitals",
]);

/**
 * Capability-gated tools stay off the launcher until the host says they exist.
 * Unknown keeps an already-open tool mounted so a loading read cannot close it.
 */
export function isDockToolLaunchable(
  surface: RightUtilityDockSurfaceId,
  capabilities: DockToolCapabilities,
): boolean {
  // One pull request opens for a named identity, never blank from the + menu.
  if (surface === "pull-request") return false;
  // Chat has no bound Project folder, so Files opens only from a cited file.
  if (surface === "files" && capabilities.folderlessMode === true) return false;
  if (capabilities.serverCheckout === true && !SERVER_CHECKOUT_TOOLS.has(surface)) return false;
  if (capabilities.serverWork === true && !SERVER_WORK_TOOLS.has(surface)) return false;
  if (surface === "decisions") return capabilities.hasExistingThread;
  if (surface === "plan") return capabilities.hasPlanArtifact === true;
  if (surface === "delivery") return capabilities.hasDelivery === true;
  if (surface === "document") return capabilities.hasWrittenDocument;
  if (surface === "navigator") return capabilities.hasNavigator === true;
  // Always listed: a tool that comes and goes with the Project moved the
  // menu under the pointer. `dockToolUnavailableReason` draws it disabled.
  if (surface === "ios-simulator") return true;
  if (surface === "agents") {
    return (
      capabilities.hasExistingThread ||
      capabilities.hasChildRuns === true ||
      capabilities.addAgentInvoked
    );
  }
  return true;
}

export function isDockToolStillOpenable(
  surface: RightUtilityDockSurfaceId,
  capabilities: DockToolCapabilities,
): boolean {
  if (surface === "pull-request") return true;
  if (surface === "files" && capabilities.folderlessMode === true) {
    return capabilities.hasCitedFile === true;
  }
  if (capabilities.serverCheckout === true && !SERVER_CHECKOUT_TOOLS.has(surface)) return false;
  if (capabilities.serverWork === true && !SERVER_WORK_TOOLS.has(surface)) return false;
  if (surface === "decisions") return capabilities.hasExistingThread;
  if (surface === "plan") return capabilities.hasPlanArtifact !== false;
  if (surface === "delivery") return capabilities.hasDelivery !== false;
  if (surface === "document") return capabilities.hasWrittenDocument;
  if (surface === "navigator") return capabilities.hasNavigator === true;
  if (surface === "ios-simulator") return capabilities.hasAppleSimulator;
  if (surface === "agents") {
    return (
      capabilities.hasExistingThread ||
      capabilities.hasChildRuns !== false ||
      capabilities.addAgentInvoked
    );
  }
  return true;
}

/**
 * Why a listed tool cannot be pressed now, or undefined when it can. The
 * simulator is always in the tool lists so the menus keep one size; without an
 * iOS app in the Project it is drawn greyed with this reason in its tooltip.
 */
export function dockToolUnavailableReason(
  surface: RightUtilityDockSurfaceId,
  capabilities: Pick<DockToolCapabilities, "hasAppleSimulator">,
  hasProject: boolean,
): string | undefined {
  if (surface === "ios-simulator" && !capabilities.hasAppleSimulator) {
    return hasProject ? "This Project has no iOS app" : "Choose a Project with an iOS app";
  }
  return undefined;
}

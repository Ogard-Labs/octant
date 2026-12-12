import type { ThreadPlanCommand, ThreadPlanUpdated } from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";
import {
  createPlanClient,
  PlanClientFailure,
  type PlanClient,
  type ThreadPlanProjection,
} from "./planClient";

/**
 * Thread Plan client over a phone's paired session: reads a thread's active
 * plan (`GET /api/plans`) and executes Full host-person plan commands
 * (`POST /api/plans/commands`). No window capability is sent.
 */
export function createMobilePlanClient(transport: MobileRemoteTransport): PlanClient {
  return createPlanClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    windowCapability: "",
    fetch: createMobileProductFetch(transport),
  });
}

export type MobileThreadPlanRead =
  | { readonly status: "ready"; readonly projection: ThreadPlanProjection }
  | { readonly status: "unavailable"; readonly message: string };

export async function readMobileThreadPlan(
  transport: MobileRemoteTransport,
  threadId: string,
  signal?: AbortSignal,
): Promise<MobileThreadPlanRead> {
  try {
    const projection = await createMobilePlanClient(transport).read(threadId, signal);
    return { status: "ready", projection };
  } catch (error) {
    return {
      status: "unavailable",
      message: error instanceof PlanClientFailure ? error.message : "Thread plan is unavailable.",
    };
  }
}

export type MobileThreadPlanCommandOutcome =
  | { readonly status: "updated"; readonly projection: ThreadPlanUpdated }
  | { readonly status: "refused"; readonly message: string };

export async function executeMobileThreadPlanCommand(
  transport: MobileRemoteTransport,
  command: ThreadPlanCommand,
  signal?: AbortSignal,
): Promise<MobileThreadPlanCommandOutcome> {
  try {
    const projection = await createMobilePlanClient(transport).execute(command, signal);
    return { status: "updated", projection };
  } catch (error) {
    return {
      status: "refused",
      message: error instanceof PlanClientFailure ? error.message : "Plan change failed.",
    };
  }
}

import { decodeCheckoutThreadFailure } from "@octant/contracts";
import {
  CheckoutThreadService,
  CheckoutThreadServiceError,
} from "../checkout/checkoutThreadService";
import type { CodePlannerServiceOptions } from "../checkout/codePlannerService";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import { INHERITED_MARK_REFUSAL } from "../context/inheritedExternalContentMark";

/**
 * How a confirmed proposal creates its thread: through the ordinary creation
 * command, telling apart a creation the host refused before it changed
 * anything from one whose outcome it must look at.
 */
export function createPlannerThreadCreation(
  service: () => Pick<CheckoutThreadRouteService, "execute"> | CheckoutThreadService,
): CodePlannerServiceOptions["createThread"] {
  return async (windowId, creation, signal, executionContext) => {
    const threads = service();
    if (threads instanceof CheckoutThreadService) {
      let creationStarted = false;
      try {
        return await threads.execute(windowId, creation, signal, {
          ...executionContext,
          onCreationBoundary: () => {
            creationStarted = true;
          },
        });
      } catch (error) {
        if (
          !creationStarted &&
          threads.execute === CheckoutThreadService.prototype.execute &&
          error instanceof CheckoutThreadServiceError
        )
          return { kind: "creation-not-started", failure: error.failure };
        throw error;
      }
    }
    if (executionContext.inheritedMark !== undefined) {
      return {
        kind: "creation-not-started",
        failure: decodeCheckoutThreadFailure({
          category: "unavailable",
          message: INHERITED_MARK_REFUSAL,
        }),
      };
    }
    return threads.execute(windowId, creation, signal);
  };
}

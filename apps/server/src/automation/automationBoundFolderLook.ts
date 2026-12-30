import type { AutomationDefinition } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";

type AnyBinding = AutomationDefinition["binding"];
type CheckoutBinding = Pick<
  Extract<AnyBinding, { readonly kind: typeof THREAD_ROUTE.checkout }>,
  "kind" | "projectId" | "checkoutId"
>;
type Binding =
  | CheckoutBinding
  | Exclude<AnyBinding, { readonly kind: typeof THREAD_ROUTE.checkout }>;

/**
 * The host's own look at the checkout an automation is bound to. A restart
 * leaves every checkout Waiting until something looks, so an automation that
 * shares an event source holds the source's receipts back until then. One look
 * settles it: a folder that is gone can stay Waiting afterwards, and holding
 * on for it would stop the other automations' events for good.
 */
export function createBoundFolderLook(options: {
  readonly look: (binding: CheckoutBinding) => Promise<void>;
  readonly isWaiting: (checkoutId: CheckoutBinding["checkoutId"]) => boolean;
}) {
  const looked = new Set<string>();
  return {
    recheck: async (binding: Binding): Promise<void> => {
      if (binding.kind !== THREAD_ROUTE.checkout) return;
      try {
        await options.look(binding);
      } finally {
        looked.add(String(binding.checkoutId));
      }
    },
    notLookedAt: (binding: Binding): boolean =>
      binding.kind === THREAD_ROUTE.checkout &&
      !looked.has(String(binding.checkoutId)) &&
      options.isWaiting(binding.checkoutId),
  };
}

import type { OpenAiCompatibleProviderConfiguration } from "@octant/contracts";
import type { SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import { subscriptionOAuthOffers } from "@octant/domain";

/**
 * How Settings names each sign-in it offers as a new endpoint. A catalog offer
 * with no entry here is still honoured on an endpoint that already points at
 * its URL, but is not offered as a one-step sign-in.
 */
export const SIGN_IN_ENDPOINTS: Readonly<
  Record<
    string,
    {
      readonly action: string;
      readonly displayName: string;
      readonly description: string;
      readonly glyph: string;
      readonly protocol: OpenAiCompatibleProviderConfiguration["protocol"];
      /** Requests run against a plan the person pays for, so none is billed by the token. */
      readonly plan?: true;
    }
  >
> = {
  // The plan route speaks only the Responses protocol; the driver refuses a
  // Chat Completions request under it before anything leaves the host.
  "chatgpt-plan": {
    action: "Sign in with ChatGPT",
    displayName: "ChatGPT plan",
    description: "Use your ChatGPT subscription. No API key.",
    glyph: "openai-image",
    protocol: "responses",
    plan: true,
  },
  openrouter: {
    action: "Sign in with OpenRouter",
    displayName: "OpenRouter",
    description: "One sign-in for many models, billed by OpenRouter.",
    glyph: "model-endpoint",
    protocol: "auto",
  },
};

/** The catalog's sign-ins Settings offers as new endpoints, ChatGPT first. */
export function offeredSignIns(): ReadonlyArray<SubscriptionOAuthOffer> {
  const offers = subscriptionOAuthOffers();
  return Object.keys(SIGN_IN_ENDPOINTS).flatMap((descriptorId) =>
    offers.filter(
      (offer) =>
        String(offer.descriptor.descriptorId) === descriptorId &&
        offer.driverKinds.includes("openai-compatible"),
    ),
  );
}

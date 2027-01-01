import type { HostOAuthDescriptor, SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import type {
  AnthropicCompatibleProviderConfiguration,
  OpenAiCompatibleProviderConfiguration,
} from "@octant/contracts/providers";

/**
 * Descriptors that offer host-driven sign-in beside an API key.
 * The wire schema stays in contracts. This catalog is the product list.
 * Hugging Face OAuth is included only when a sanctioned public native client
 * registration ID is provided by the host; manual token entry always works
 * independently without registration.
 */
export function subscriptionOAuthOffers(options?: {
  readonly huggingFaceClientId?: string | undefined;
}): readonly SubscriptionOAuthOffer[] {
  const hf = huggingFaceSubscriptionOAuthOffer(options?.huggingFaceClientId);
  return hf === undefined
    ? [openRouterOffer, chatGptPlanOffer]
    : [openRouterOffer, chatGptPlanOffer, hf];
}

export const HUGGING_FACE_ROUTER_ENDPOINT = "https://router.huggingface.co/v1";
export const HUGGING_FACE_INFERENCE_SCOPE = "inference-api";

/**
 * Builds the sanctioned public PKCE sign-in offer for Hugging Face routed
 * inference (`openid`, `profile`, `inference-api`), strictly bound to
 * `https://router.huggingface.co/v1`. Returns `undefined` when no registered
 * public client ID is configured on this host so Settings can show an honest
 * unavailable-registration state alongside manual token entry.
 */
export function huggingFaceSubscriptionOAuthOffer(
  clientId: string | undefined,
): SubscriptionOAuthOffer | undefined {
  const trimmed = clientId?.trim();
  if (trimmed === undefined || trimmed.length === 0) return undefined;
  return {
    descriptor: {
      descriptorId: "huggingface" as HostOAuthDescriptor["descriptorId"],
      clientId: trimmed,
      flow: "authorization-code-pkce",
      authorizationEndpoint: "https://huggingface.co/oauth/authorize",
      tokenEndpoint: "https://huggingface.co/oauth/token",
      scopes: ["openid", "profile", HUGGING_FACE_INFERENCE_SCOPE],
      termsId: "huggingface-inference-terms-1" as HostOAuthDescriptor["termsId"],
    },
    accountLabel: "Hugging Face account",
    termsSummary:
      "Octant signs you in with Hugging Face PKCE and stores the grant in the local credential broker. Speech requests route through router.huggingface.co to external inference providers and may draw from shared PRO credits or bill your account after credits are used.",
    driverKinds: ["openai-compatible"],
    allowedEndpoint: HUGGING_FACE_ROUTER_ENDPOINT,
  };
}

/**
 * Verifies that a Hugging Face OAuth grant is actually bound to the official
 * Hugging Face router origin and holds the `inference-api` scope (refusing
 * identity-only `openid`/`profile` logins, wrong origins, and unrelated OAuth
 * descriptors).
 */
export function isHuggingFaceOAuthGrantSufficientForSpeech(input: {
  readonly descriptorId: string | undefined;
  readonly baseUrl: string;
  readonly grantedScopes: ReadonlyArray<string>;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (input.descriptorId !== "huggingface") {
    return { ok: false, reason: "This sign-in is not a Hugging Face OAuth grant." };
  }
  let parsed: URL;
  try {
    parsed = new URL(input.baseUrl);
  } catch {
    return {
      ok: false,
      reason: "Hugging Face speech requires a valid https://router.huggingface.co/v1 endpoint.",
    };
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "router.huggingface.co" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    normalizedPath !== "/v1"
  ) {
    return {
      ok: false,
      reason:
        "Hugging Face OAuth speech grants are pinned strictly to https://router.huggingface.co/v1.",
    };
  }
  if (!input.grantedScopes.includes(HUGGING_FACE_INFERENCE_SCOPE)) {
    return {
      ok: false,
      reason:
        "Your Hugging Face sign-in lacks the inference-api scope. Sign in again with inference permission or configure a token.",
    };
  }
  return { ok: true };
}

/**
 * The catalog sign-in an endpoint expects, if any. An endpoint that signs in
 * with its organization expects none: it is never also a catalog sign-in.
 */
export function subscriptionDescriptorIdOf(
  configuration: OpenAiCompatibleProviderConfiguration | AnthropicCompatibleProviderConfiguration,
): string | undefined {
  return "oauthDescriptorId" in configuration ? configuration.oauthDescriptorId : undefined;
}

/**
 * OpenRouter signs in through its PKCE key-issuing path: the user authorizes
 * at openrouter.ai/auth with a loopback callback, and the code is exchanged
 * at api/v1/auth/keys for a user-controlled API key the host keeps in the
 * broker. There is no client registration and no refresh token, so the entry
 * declares the `openrouter-pkce` dialect and an empty scope list. The sign-in
 * may only attach to the OpenRouter API endpoint itself.
 */
const openRouterOffer: SubscriptionOAuthOffer = {
  descriptor: {
    descriptorId: "openrouter" as HostOAuthDescriptor["descriptorId"],
    dialect: "openrouter-pkce",
    flow: "authorization-code-pkce",
    authorizationEndpoint: "https://openrouter.ai/auth",
    tokenEndpoint: "https://openrouter.ai/api/v1/auth/keys",
    scopes: [],
    termsId: "openrouter-terms-1" as HostOAuthDescriptor["termsId"],
  },
  accountLabel: "OpenRouter account",
  termsSummary:
    "Octant signs you in to OpenRouter with OpenRouter's own PKCE flow and stores the issued API key in the local credential broker. The key stays on this host; OpenRouter's terms apply.",
  driverKinds: ["openai-compatible"],
  allowedEndpoint: "https://openrouter.ai/api/v1",
};

/**
 * Sign in with ChatGPT for open-source and local apps. The first sign-in
 * registers Octant as a user-defined agent: the authorize request carries the
 * `dynamic_agent_client` placeholder plus the agent name hint and a stable
 * host id, and the callback returns the issued client id the host keeps for
 * every later exchange and refresh. The sign-in may only attach to the
 * OpenAI API endpoint itself, and the request profile the driver applies on
 * this route enforces the plan preview's limitations.
 */
const chatGptPlanOffer: SubscriptionOAuthOffer = {
  descriptor: {
    descriptorId: "chatgpt-plan" as HostOAuthDescriptor["descriptorId"],
    dialect: "chatgpt-plan-siwc",
    flow: "authorization-code-pkce",
    authorizationEndpoint: "https://auth.openai.com/api/accounts/authorize",
    tokenEndpoint: "https://auth.openai.com/api/accounts/oauth/token",
    scopes: [
      "openid",
      "profile",
      "email",
      "offline_access",
      "resource.invoke",
      "chatgpt.tokens.use.direct",
    ],
    termsId: "chatgpt-plan-terms-1" as HostOAuthDescriptor["termsId"],
    agentNameHint: "Octant",
  },
  accountLabel: "ChatGPT plan",
  termsSummary:
    "Octant signs you in with your ChatGPT account and stores the tokens in the local credential broker. Requests run against your ChatGPT plan; the Sign in with ChatGPT terms apply.",
  driverKinds: ["openai-compatible"],
  allowedEndpoint: "https://api.openai.com/v1",
};

import {
  decodeHostOAuthDescriptor,
  decodeSubscriptionOAuthOffer,
} from "@octant/contracts/host-oauth";
import { describe, expect, it } from "vitest";
import {
  HUGGING_FACE_INFERENCE_SCOPE,
  HUGGING_FACE_ROUTER_ENDPOINT,
  huggingFaceSubscriptionOAuthOffer,
  isHuggingFaceOAuthGrantSufficientForSpeech,
  subscriptionOAuthOffers,
} from "./subscriptionOAuthCatalog";

describe("subscription OAuth catalog", () => {
  it("offers OpenRouter as the first catalog entry", () => {
    const offers = subscriptionOAuthOffers();
    expect(offers.map((offer) => offer.descriptor.descriptorId)).toEqual([
      "openrouter",
      "chatgpt-plan",
    ]);
    const openRouter = offers[0];
    if (openRouter === undefined) throw new Error("missing OpenRouter offer");
    expect(openRouter.descriptor.dialect).toBe("openrouter-pkce");
    expect(openRouter.descriptor.flow).toBe("authorization-code-pkce");
    expect(openRouter.descriptor.authorizationEndpoint).toBe("https://openrouter.ai/auth");
    expect(openRouter.descriptor.tokenEndpoint).toBe("https://openrouter.ai/api/v1/auth/keys");
    expect(openRouter.allowedEndpoint).toBe("https://openrouter.ai/api/v1");
    expect(openRouter.driverKinds).toEqual(["openai-compatible"]);
  });

  it("offers the ChatGPT plan sign-in with the SIWC dialect and endpoints", () => {
    const offers = subscriptionOAuthOffers();
    const chatGpt = offers.find((offer) => offer.descriptor.descriptorId === "chatgpt-plan");
    if (chatGpt === undefined) throw new Error("missing ChatGPT plan offer");
    expect(chatGpt.descriptor.dialect).toBe("chatgpt-plan-siwc");
    expect(chatGpt.descriptor.flow).toBe("authorization-code-pkce");
    expect(chatGpt.descriptor.authorizationEndpoint).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
    expect(chatGpt.descriptor.tokenEndpoint).toBe(
      "https://auth.openai.com/api/accounts/oauth/token",
    );
    expect(chatGpt.descriptor.scopes).toEqual([
      "openid",
      "profile",
      "email",
      "offline_access",
      "resource.invoke",
      "chatgpt.tokens.use.direct",
    ]);
    expect(chatGpt.descriptor.agentNameHint).toBe("Octant");
    expect(chatGpt.allowedEndpoint).toBe("https://api.openai.com/v1");
    expect(chatGpt.driverKinds).toEqual(["openai-compatible"]);
    expect(chatGpt.accountLabel).toBe("ChatGPT plan");
  });

  it("never carries a host id in the ChatGPT plan catalog entry", () => {
    // The server binds the host's derived id when a sign-in begins.
    const catalog = subscriptionOAuthOffers().find(
      (offer) => offer.descriptor.descriptorId === "chatgpt-plan",
    );
    if (catalog === undefined) throw new Error("missing ChatGPT plan offer");
    expect(catalog.descriptor.extAgentHostId).toBeUndefined();
  });

  it("round-trips every catalog entry through the wire schemas", () => {
    for (const offer of subscriptionOAuthOffers()) {
      expect(decodeSubscriptionOAuthOffer(offer)).toEqual(offer);
      expect(decodeHostOAuthDescriptor(offer.descriptor)).toEqual(offer.descriptor);
    }
  });

  it("offers Hugging Face PKCE only when a registered client id exists, and rejects missing inference-api scope or wrong origin", () => {
    expect(huggingFaceSubscriptionOAuthOffer(undefined)).toBeUndefined();
    expect(huggingFaceSubscriptionOAuthOffer("   ")).toBeUndefined();

    const hf = huggingFaceSubscriptionOAuthOffer("hf-public-client-123");
    if (hf === undefined) throw new Error("expected Hugging Face offer");
    expect(decodeSubscriptionOAuthOffer(hf)).toEqual(hf);
    expect(decodeHostOAuthDescriptor(hf.descriptor)).toEqual(hf.descriptor);
    expect(hf.descriptor.flow).toBe("authorization-code-pkce");
    expect(hf.descriptor.scopes).toEqual(["openid", "profile", HUGGING_FACE_INFERENCE_SCOPE]);
    expect(hf.allowedEndpoint).toBe(HUGGING_FACE_ROUTER_ENDPOINT);
    expect(
      subscriptionOAuthOffers({ huggingFaceClientId: "hf-public-client-123" }).map(
        (offer) => offer.descriptor.descriptorId,
      ),
    ).toEqual(["openrouter", "chatgpt-plan", "huggingface"]);

    // Identity-only login is refused.
    expect(
      isHuggingFaceOAuthGrantSufficientForSpeech({
        descriptorId: "huggingface",
        baseUrl: HUGGING_FACE_ROUTER_ENDPOINT,
        grantedScopes: ["openid", "profile"],
      }).ok,
    ).toBe(false);

    // Wrong origin is refused.
    expect(
      isHuggingFaceOAuthGrantSufficientForSpeech({
        descriptorId: "huggingface",
        baseUrl: "https://evil.example/v1",
        grantedScopes: ["openid", "profile", HUGGING_FACE_INFERENCE_SCOPE],
      }).ok,
    ).toBe(false);

    // Valid grant bound to official router passes.
    expect(
      isHuggingFaceOAuthGrantSufficientForSpeech({
        descriptorId: "huggingface",
        baseUrl: HUGGING_FACE_ROUTER_ENDPOINT,
        grantedScopes: ["openid", "profile", HUGGING_FACE_INFERENCE_SCOPE],
      }),
    ).toEqual({ ok: true });
  });
});

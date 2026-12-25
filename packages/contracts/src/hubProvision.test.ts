import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { PersistedHubMembershipChangedPayload } from "./hubMembership";
import { ComputerLinkAccess } from "./computerLinks";
import {
  decodeHubAutoApplyRequest,
  decodeHubOfferBody,
  decodeHubOfferDelivery,
  looksLikeSecret,
} from "./hubProvision";

const endpoint = {
  kind: "model-endpoint",
  family: "openai-compatible",
  displayName: "Home gateway",
  baseUrl: "https://gateway.example.test/v1",
  protocol: "auto",
  authentication: "key",
  manualModelIds: ["model-a"],
} as const;

const profile = {
  kind: "agent-profile",
  displayName: "Reviewer",
  approvedSkillIds: [],
  toolConstraints: [],
  modelConstraints: [],
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  compatibleModes: ["work"],
} as const;

describe("a hub offer", () => {
  it("accepts an endpoint row and a profile that carry no secret", () => {
    expect(decodeHubOfferBody(endpoint)).toMatchObject({ kind: "model-endpoint" });
    expect(decodeHubOfferBody(profile)).toMatchObject({ kind: "agent-profile" });
  });

  it("checks both the prompt and the schedule of a routine offer", () => {
    const offer = {
      kind: "routine",
      mode: "work",
      displayName: "Weekly review",
      taskPrompt: "Summarize the week.",
      trigger: { kind: "weekly-local", weekdays: [5], localTime: "14:00", timeZone: "Europe/Oslo" },
    };
    expect(decodeHubOfferBody(offer)).toEqual(offer);
    expect(() => decodeHubOfferBody({ ...offer, taskPrompt: "" })).toThrow();
    expect(() =>
      decodeHubOfferBody({ ...offer, trigger: { ...offer.trigger, weekdays: [5, 5] } }),
    ).toThrow();
  });

  it("refuses an endpoint row with any field a key could ride in", () => {
    for (const extra of [
      { apiKey: "anything" },
      { headers: { authorization: "x" } },
      { credentialRef: "broker://item" },
    ]) {
      expect(() => decodeHubOfferBody({ ...endpoint, ...extra })).toThrow();
    }
    for (const baseUrl of [
      "https://user:pass@gateway.example.test/v1",
      "https://gateway.example.test/v1?key=abc",
      "https://gateway.example.test/v1#token",
      "http://gateway.example.test/v1",
    ]) {
      expect(() => decodeHubOfferBody({ ...endpoint, baseUrl })).toThrow();
    }
  });

  it("refuses a profile whose text looks like a credential or that names an id or scope", () => {
    expect(() =>
      decodeHubOfferBody({ ...profile, instructions: "Call it with sk-abcdefghijklmnopqrstuv01." }),
    ).toThrow();
    expect(() => decodeHubOfferBody({ ...profile, secretRef: "keychain:item" })).toThrow();
    expect(() => decodeHubOfferBody({ ...profile, scope: { scopeKind: "user" } })).toThrow();
  });

  it("recognises the shapes of keys without flagging ordinary prose", () => {
    expect(looksLikeSecret("ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toBe(true);
    expect(looksLikeSecret("-----BEGIN PRIVATE KEY-----")).toBe(true);
    expect(looksLikeSecret("Review the change and list the risks.")).toBe(false);
  });

  it("refuses a delivery with a field the offer does not define", () => {
    expect(() =>
      decodeHubOfferDelivery({
        offerId: "55555555-5555-4555-8555-555555555555",
        offer: endpoint,
        token: "x",
      }),
    ).toThrow();
  });

  it("decodes old plugin deliveries, audit records, and automatic setup preferences", () => {
    const offerId = "55555555-5555-4555-8555-555555555555";
    const offer = {
      kind: "plugin",
      catalogId: "octant",
      entryId: "review-helper",
      expectedDigest: `sha256:${"a".repeat(64)}`,
    };
    const change = {
      actingPrincipal: { kind: "local-window" },
      change: "provision-applied",
      offerId,
      provisionKind: "plugin",
      provisionMode: "auto",
    };
    const access = {
      incoming: "off",
      outgoing: false,
      projects: [],
      sendMoves: false,
      receiveMoves: false,
      receiveSetup: true,
      autoApplySetup: ["update-channel", "plugin", "agent-profile"],
    };
    expect(decodeHubOfferDelivery({ offerId, offer })).toEqual({ offerId, offer });
    expect(Schema.decodeUnknownSync(PersistedHubMembershipChangedPayload)(change)).toEqual(change);
    expect(Schema.decodeUnknownSync(ComputerLinkAccess)(access)).toEqual(access);
    expect(decodeHubAutoApplyRequest({ kind: "plugin", enabled: true })).toBeDefined();
  });

  it("rejects automatic setup requests for endpoints and routines", () => {
    expect(() => decodeHubAutoApplyRequest({ kind: "routine", enabled: true })).toThrow();
    expect(() => decodeHubAutoApplyRequest({ kind: "model-endpoint", enabled: true })).toThrow();
  });
});

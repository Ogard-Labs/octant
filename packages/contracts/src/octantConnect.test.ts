import { describe, expect, it } from "vitest";
import {
  ConnectName,
  decodeConnectAbout,
  decodeConnectHostCommand,
  decodeConnectOpenRequest,
  decodeConnectThreadSettingsWrite,
  isConnectAddress,
} from "./octantConnect";
import { Schema } from "effect";

describe("a Connect address", () => {
  it("is an origin over https, or http on loopback", () => {
    for (const right of ["https://octant.example.com", "https://a.b:8443", "http://127.0.0.1:4110"])
      expect(isConnectAddress(right)).toBe(true);
    for (const wrong of [
      "http://octant.example.com",
      "https://octant.example.com/",
      "https://octant.example.com/path",
      "https://me@octant.example.com",
      "wss://octant.example.com",
      "octant.example.com",
    ])
      expect(isConnectAddress(wrong)).toBe(false);
  });
});

describe("Connect wire shapes", () => {
  it("refuses a name that could disguise itself", () => {
    const isName = Schema.is(ConnectName);
    expect(isName("Studio")).toBe(true);
    expect(isName("Stud\u202Eoi")).toBe(false);
    expect(isName("Studio\nhttps://x")).toBe(false);
  });

  it("refuses a field it does not know", () => {
    const about = {
      service: "octant-connect",
      wireVersion: 1,
      address: "https://octant.example.com",
      email: true,
    };
    expect(decodeConnectAbout(about)).toEqual(about);
    expect(() => decodeConnectAbout({ ...about, addresses: ["a@example.com"] })).toThrow();
    expect(() => decodeConnectAbout({ ...about, wireVersion: 2 })).toThrow();
    expect(() => decodeConnectHostCommand({ kind: "pair" })).toThrow();
  });

  it("rejects authority, account, appearance and out-of-range fields in shared thread settings", () => {
    const settings = {
      putAwayThreadsWhenDone: true,
      threadSettleRules: { afterInactiveDays: 14 },
      completedThreadArchiveAfterDays: null,
      stalledTurnLimitMinutes: 15,
      fullAccessStalledTurnLimitMinutes: null,
      providerToolCallPauseLimitMinutes: 60,
      backgroundSessionIdleLimitMinutes: null,
      autoCompactOctantWindowPercent: 85,
      autoCompactRuntimeWindowPercent: null,
      autoCompactIdleMinutes: 15,
      autoCompactLimitPercent: null,
      claudeQuietCompaction: "never",
      backgroundCompaction: false,
      claudeScheduleCompaction: true,
    };
    const write = (change: object) => ({
      baseRevision: 0,
      signed: {
        settings: { ...settings, ...change },
        by: "a".repeat(64),
        signature: "b".repeat(86),
      },
    });
    expect(decodeConnectThreadSettingsWrite(write({}))).toEqual(write({}));
    for (const patch of [
      { threadSettleRules: { afterInactiveDays: 2 } },
      { threadSettleRules: { providerTelemetry: true } },
      { completedThreadArchiveAfterDays: 0 },
      { autoCompactIdleMinutes: 1 },
      { fullAccessStalledTurnLimitMinutes: 999 },
      { accountCompaction: {} },
      { botsEnabled: true },
      { sidebarMaterial: "opaque" },
      { providerCredentialPassThrough: {} },
    ])
      expect(() => decodeConnectThreadSettingsWrite(write(patch))).toThrow();
  });

  it("reads a socket's first message from its signed text", () => {
    const body = {
      hostId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11",
      identityFingerprint: "a".repeat(64),
      pairingKeyFingerprint: "b".repeat(64),
    };
    expect(decodeConnectOpenRequest(JSON.stringify(body))).toEqual(body);
    expect(() => decodeConnectOpenRequest("{")).toThrow();
  });
});

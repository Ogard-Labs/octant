import { describe, expect, it } from "vitest";
import {
  CONNECT_THREAD_GROUPS,
  DEFAULT_CONNECT_THREAD_GROUPS,
  ConnectName,
  type ConnectThreadSettingsPart,
  decodeConnectAbout,
  decodeConnectHostCommand,
  decodeConnectHostStatus,
  decodeConnectOpenRequest,
  decodeConnectThreadGroups,
  decodeConnectThreadSettingsCopy,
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

describe("selective thread settings sync", () => {
  const settle = {
    group: "settle",
    putAwayThreadsWhenDone: true,
    threadSettleRules: { afterInactiveDays: 14 },
  } as const;
  const archive = { group: "archive", completedThreadArchiveAfterDays: null } as const;
  const limits = {
    group: "limits",
    stalledTurnLimitMinutes: 15,
    fullAccessStalledTurnLimitMinutes: null,
    providerToolCallPauseLimitMinutes: 60,
    backgroundSessionIdleLimitMinutes: null,
  } as const;
  const compaction = {
    group: "compaction",
    autoCompactOctantWindowPercent: 85,
    autoCompactRuntimeWindowPercent: null,
    autoCompactIdleMinutes: 15,
    autoCompactLimitPercent: null,
    claudeQuietCompaction: "never",
    backgroundCompaction: false,
    claudeScheduleCompaction: true,
  } as const;
  const parts = [
    settle,
    archive,
    limits,
    compaction,
  ] satisfies readonly ConnectThreadSettingsPart[];
  const signed = (settings: unknown, revision = 2) => ({
    settings,
    revision,
    by: "a".repeat(64),
    signature: "b".repeat(86),
  });

  it("defaults to Settle and archive and accepts only a nonempty set of known groups", () => {
    expect(DEFAULT_CONNECT_THREAD_GROUPS).toEqual(["settle", "archive"]);
    expect(decodeConnectThreadGroups(CONNECT_THREAD_GROUPS)).toEqual(
      parts.map((part) => part.group),
    );
    const command = { kind: "sync-thread-settings", enabled: true };
    const selected = { ...command, groups: ["limits", "settle"] };
    expect(decodeConnectHostCommand(selected)).toEqual(selected);
    for (const groups of [[], ["limits", "limits"], ["appearance"], ["settle", ""], "archive"]) {
      expect(() => decodeConnectThreadGroups(groups)).toThrow();
      expect(() => decodeConnectHostCommand({ ...command, groups })).toThrow();
    }
  });

  it("distinguishes deletion from a copy without a requested group and keeps each revision", () => {
    const deleted = { status: "ok", revision: 2 };
    for (const copy of [
      deleted,
      { ...deleted, signed: [] },
      { ...deleted, signed: [signed(settle, 1), signed(archive)] },
    ]) {
      expect(decodeConnectThreadSettingsCopy(copy)).toEqual(copy);
    }
    const write = { baseRevision: 1, signed: parts.map((part) => signed(part)) };
    expect(decodeConnectThreadSettingsWrite(write)).toEqual(write);
    expect(() => decodeConnectThreadSettingsWrite({ ...write, signed: [] })).toThrow();
    for (const malformed of [
      signed(settle),
      [signed(settle), signed(settle, 1)],
      [signed(archive, 0)],
      [{ ...signed(archive), by: "another computer" }],
      [{ ...signed(archive), signature: "" }],
    ]) {
      expect(() => decodeConnectThreadSettingsCopy({ ...deleted, signed: malformed })).toThrow();
      expect(() => decodeConnectThreadSettingsWrite({ ...write, signed: malformed })).toThrow();
    }
  });

  it("refuses fields from another group, account or computer and enforces each setting's bounds", () => {
    for (const settings of [
      { ...settle, threadSettleRules: { afterInactiveDays: 2 } },
      { ...settle, threadSettleRules: { providerTelemetry: true } },
      { ...settle, completedThreadArchiveAfterDays: 7 },
      { ...archive, completedThreadArchiveAfterDays: 0 },
      { ...archive, group: "limits" },
      { ...limits, fullAccessStalledTurnLimitMinutes: 999 },
      { ...limits, providerToolCallPauseLimitMinutes: 1 },
      { ...compaction, autoCompactIdleMinutes: 1 },
      { ...compaction, accountCompaction: {} },
      { ...compaction, backgroundCompaction: "on" },
      { ...archive, botsEnabled: true },
      { ...archive, sidebarMaterial: "opaque" },
      { ...archive, providerCredentialPassThrough: {} },
    ]) {
      const batch = [signed(settings)];
      expect(() => decodeConnectThreadSettingsWrite({ baseRevision: 1, signed: batch })).toThrow();
      expect(() =>
        decodeConnectThreadSettingsCopy({ status: "ok", revision: 2, signed: batch }),
      ).toThrow();
    }
  });

  it("carries just the conflicting groups in the status and the revision-bound choice", () => {
    const status = {
      standing: { kind: "in" },
      asking: [],
      reachable: true,
      remoteAccess: "on",
      profile: { kind: "off" },
    };
    const choice = { mine: [archive], revision: 4 };
    const conflict = {
      kind: "choose",
      groups: ["settle", "archive"],
      ...choice,
      theirs: [{ ...archive, completedThreadArchiveAfterDays: 30 }],
    };
    const command = { kind: "choose-thread-settings", keep: "connect", ...choice };
    expect(decodeConnectHostStatus({ ...status, threadSettings: conflict }).threadSettings).toEqual(
      conflict,
    );
    expect(decodeConnectHostCommand(command)).toEqual(command);
    for (const mine of [[], [archive, archive], [{ ...archive, sidebarMaterial: "system" }]]) {
      expect(() => decodeConnectHostCommand({ ...command, mine })).toThrow();
      expect(() =>
        decodeConnectHostStatus({ ...status, threadSettings: { ...conflict, mine } }),
      ).toThrow();
    }
  });
});

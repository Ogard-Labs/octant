import { describe, expect, it } from "vitest";
import {
  ConnectName,
  decodeConnectAbout,
  decodeConnectBrowserAddRequest,
  decodeConnectNotices,
  decodeConnectShareEndRequest,
  decodeConnectTermsAnswer,
  decodeConnectHostCommand,
  decodeConnectHostStatus,
  decodeConnectOpenRequest,
  isConnectAddress,
  CONNECT_THREAD_GROUPS,
  DEFAULT_CONNECT_THREAD_GROUPS,
  type ConnectThreadSettingsPart,
  decodeConnectThreadGroups,
  decodeConnectThreadSettingsCopy,
  decodeConnectThreadSettingsWrite,
} from "./octantConnect";
import { decodeConnectLeaveRequest } from "./octantConnectCircle";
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

describe("what a service says about itself", () => {
  const terms = {
    terms: "https://octant.example.com/terms",
    privacy: "https://octant.example.com/privacy#connect",
    from: "2027-02-01",
  };

  it("links pages that a browser opens and nothing else", () => {
    expect(decodeConnectTermsAnswer({ status: "ok", terms })).toEqual({ status: "ok", terms });
    expect(decodeConnectTermsAnswer({ status: "ok" })).toEqual({ status: "ok" });
    for (const wrong of [
      "http://octant.example.com/terms",
      "javascript:alert(1)",
      "octant://terms",
      "https://me:secret@octant.example.com/terms",
      "https://octant.example.com",
      " https://octant.example.com/terms",
      `https://octant.example.com/${"a".repeat(300)}`,
    ]) {
      const answer = { status: "ok", terms: { ...terms, terms: wrong } };
      expect(() => decodeConnectTermsAnswer(answer)).toThrow();
    }
  });

  it("may say more one day, and says nothing that an app of today trips over", () => {
    const later = { status: "ok", terms: { ...terms, summary: "New prices" }, news: [] };
    expect(decodeConnectNotices(later)).toEqual({ status: "ok", terms });
  });

  it("is asked in words that leave nothing to guess", () => {
    expect(() => decodeConnectLeaveRequest({})).toThrow();
    expect(() => decodeConnectLeaveRequest({ when: "no" })).toThrow();
    expect(() => decodeConnectLeaveRequest({ when: "now", close: {} })).toThrow();
    const end = { mark: "m".repeat(43), expiresAt: 5, signature: "s".repeat(43) };
    expect(decodeConnectShareEndRequest(end)).toEqual(end);
    expect(() => decodeConnectShareEndRequest({ ...end, account: "all" })).toThrow();
    expect(() => decodeConnectShareEndRequest({ ...end, mark: "" })).toThrow();
  });
});

describe("accepting by typing", () => {
  it("has no place for another device's code in what a window is told", () => {
    const asking = {
      joinId: "44444444-4444-4444-8444-444444444444",
      entryId: "55555555-5555-4555-8555-555555555555",
      name: "Ada's phone",
      platform: "ios",
      computer: false,
      askedAt: "2027-01-02T10:00:00.000Z",
    };
    const status = {
      standing: { kind: "in" },
      asking: [asking],
      reachable: true,
      remoteAccess: "on",
      profile: { kind: "off" },
    };
    expect(decodeConnectHostStatus(status)).toEqual(status);
    expect(() =>
      decodeConnectHostStatus({ ...status, asking: [{ ...asking, code: "4829 1507" }] }),
    ).toThrow();
  });

  it("accepts by the typed code alone, never by a request the window picks", () => {
    const accept = { kind: "accept", code: "4829 1507" };
    expect(decodeConnectHostCommand(accept)).toEqual(accept);
    const joinId = "44444444-4444-4444-8444-444444444444";
    for (const wrong of [
      { ...accept, joinId },
      { kind: "accept", joinId },
      { ...accept, code: "48291507" },
      { ...accept, code: "482 915" },
    ]) {
      expect(() => decodeConnectHostCommand(wrong)).toThrow();
    }
  });
});

describe("the way back from the browser", () => {
  it("is a port of this computer or the phone app, and nowhere else", () => {
    const add = (back: unknown) => decodeConnectBrowserAddRequest({ add: "passkey", back });
    for (const back of [
      { kind: "app" },
      { kind: "loopback", port: 1024 },
      { kind: "loopback", port: 65_535 },
    ]) {
      expect(add(back)).toEqual({ add: "passkey", back });
    }
    for (const back of [
      undefined,
      { kind: "loopback" },
      { kind: "loopback", port: 1023 },
      { kind: "loopback", port: 65_536 },
      { kind: "loopback", port: 4110.5 },
      { kind: "loopback", port: 4110, host: "octant.example.com" },
      { kind: "app", url: "https://octant.example.com" },
    ]) {
      expect(() => add(back)).toThrow();
    }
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

import {
  CONNECT_CARRY_WINDOW_BYTES,
  CONNECT_NAME_MAX_CHARACTERS,
  type ConnectRole,
  type UserProfile,
} from "@octant/contracts";
import { defaultShellSettings } from "./shellPolicy";
import { describe, expect, it } from "vitest";
import {
  CONNECT_RETURN_CODE,
  ConnectReceiveWindow,
  ConnectSendWindow,
  connectAddressFromTyped,
  connectDevicePayload,
  connectDigitCode,
  connectEmailKey,
  connectEntryIsIdle,
  connectNameBeforeAccepted,
  connectMayLeave,
  connectNameFrom,
  connectPageIsOwn,
  connectProofIsTimely,
  connectProofPayload,
  connectReturnLink,
  connectRoleMay,
  connectThreadSettingsOf,
  connectThreadSettingsPart,
  connectThreadSettingsPatch,
  connectThreadSettingsText,
  sameConnectThreadSettings,
  sameThreadSettingsPart,
  decideConnectThreadSettingsStep,
  connectServerCode,
  connectShareEndPayload,
  connectSharePassIsTimely,
  connectSharePassPayload,
  connectSignInMay,
  decideConnectProfileStep,
  decideConnectProviderSignIn,
  formatConnectProof,
  formatConnectSharePass,
  parseConnectDevicePayload,
  parseConnectProof,
  parseConnectSharePass,
  readConnectReturnLink,
  readConnectTypedCode,
  tryConnectCode,
  type ConnectAct,
} from "./octantConnectPolicy";

const HOST = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const CONNECTION = "b2a5cb44-7a55-4d1d-9a30-1d8f0f9d5c22";
const challenge = "c".repeat(43);

describe("the texts keys sign", () => {
  it("names every part of a request, and the service it is for", () => {
    const facts = {
      address: "https://octant.example.com",
      method: "GET",
      path: "/v1/account",
      bodyDigest: "d",
      at: 5,
      nonce: "n",
    };
    expect(connectProofPayload(facts)).toBe(
      "octant/connect/v1|https://octant.example.com|GET|/v1/account|d|5|n",
    );
    expect(connectProofPayload({ ...facts, address: "https://other.example.com" })).not.toBe(
      connectProofPayload(facts),
    );
  });

  it("reads back only a proof in its own form", () => {
    const proof = {
      keyFingerprint: "a".repeat(64),
      at: 1_700_000_000_000,
      nonce: "n".repeat(22),
      signature: "s".repeat(86),
    };
    const text = formatConnectProof(proof);
    expect(parseConnectProof(text)).toEqual(proof);
    for (const wrong of [undefined, "", `${text}x`, text.replace("v1", "v2"), text.toUpperCase()]) {
      expect(parseConnectProof(wrong)).toBeUndefined();
    }
  });

  it("takes a proof for a minute either way", () => {
    expect(connectProofIsTimely(0, 60_000)).toBe(true);
    expect(connectProofIsTimely(60_000, 0)).toBe(true);
    expect(connectProofIsTimely(0, 60_001)).toBe(false);
  });

  it("gives a pairing-key signer only the device text", () => {
    const facts = {
      challenge,
      hostId: HOST,
      connectAddress: "https://octant.example.com",
      connectionId: CONNECTION,
    };
    const text = connectDevicePayload(facts);
    expect(parseConnectDevicePayload(text)).toEqual(facts);
    for (const wrong of [
      undefined,
      `${text}|more`,
      text.replace("connect-device", "relay"),
      `octant/relay/v1|${challenge}|${HOST}|${HOST}`,
      connectDevicePayload({ ...facts, connectAddress: "wss://octant.example.com" }),
      connectDevicePayload({ ...facts, hostId: "someone" }),
    ]) {
      expect(parseConnectDevicePayload(wrong)).toBeUndefined();
    }
  });
});

describe("what a person types", () => {
  it("reads an address as an origin and guesses at nothing", () => {
    expect(connectAddressFromTyped(" octant.example.com ")).toBe("https://octant.example.com");
    expect(connectAddressFromTyped("https://octant.example.com/")).toBe(
      "https://octant.example.com",
    );
    expect(connectAddressFromTyped("http://localhost:4110")).toBe("http://localhost:4110");
    for (const wrong of [
      "",
      "http://octant.example.com",
      "https://octant.example.com/path",
      "https://me@octant.example.com",
      "ftp://octant.example.com",
      "two words",
    ]) {
      expect(connectAddressFromTyped(wrong)).toBeUndefined();
    }
  });

  it("spells one email address one way", () => {
    expect(connectEmailKey(" Person@Example.COM ")).toBe("person@example.com");
    // The Kelvin sign folds to a plain k, which would make this somebody else's address.
    expect(connectEmailKey("\u212aim@example.com")).not.toBe("kim@example.com");
  });

  it("reads both kinds of code however they were spaced", () => {
    expect(connectDigitCode(42)).toBe("00000042");
    expect(readConnectTypedCode("0000 0042")).toEqual({ kind: "digits", code: "00000042" });
    const printed = connectServerCode(new Uint8Array(16).fill(31));
    expect(printed).toBe("ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    expect(readConnectTypedCode(printed.toLowerCase())).toEqual({
      kind: "server",
      code: "ZZZZZZZZZZZZZZZZ",
    });
    expect(readConnectTypedCode("1234567")).toEqual({ kind: "neither" });
  });
});

describe("a code", () => {
  const fresh = { expiresAt: 100, triesUsed: 0, used: false };

  it("works once, in time, within five tries", () => {
    const first = tryConnectCode(fresh, true, 50);
    expect(first.accepted).toBe(true);
    expect(tryConnectCode(first.next, true, 51).accepted).toBe(false);
    expect(tryConnectCode(fresh, true, 100).accepted).toBe(false);
    let pending = fresh;
    for (let tries = 0; tries < 5; tries += 1) pending = tryConnectCode(pending, false, 50).next;
    expect(tryConnectCode(pending, true, 50).accepted).toBe(false);
  });
});

describe("what a sign-in may do", () => {
  it("shows a windowless computer no list and never lists a device", () => {
    expect(connectRoleMay("computer", "read-account")).toBe(false);
    expect(connectRoleMay("computer", "open-connection")).toBe(false);
    expect(connectRoleMay("computer", "sign-others-out")).toBe(false);
    expect(connectRoleMay("computer", "be-listed")).toBe(true);
    expect(connectRoleMay("device", "be-listed")).toBe(false);
    expect(connectRoleMay("device", "read-account")).toBe(true);
    expect(connectRoleMay("desktop", "read-account")).toBe(true);
    expect(connectRoleMay("desktop", "be-listed")).toBe(true);
  });

  it("changes the ways to sign in from a window on a computer alone", () => {
    expect(connectRoleMay("desktop", "change-ways-in")).toBe(true);
    expect(connectRoleMay("device", "change-ways-in")).toBe(false);
    expect(connectRoleMay("computer", "change-ways-in")).toBe(false);
  });

  // Who may: each role by its own letter, in each column.
  const LISTED = "desktop computer";
  const PERSON = "desktop device";
  const NOBODY = "";
  const rows: ReadonlyArray<
    readonly [
      act: ConnectAct,
      noList: string,
      isIn: string,
      waiting: string,
      waitingAndProven: string,
    ]
  > = [
    ["be-listed", LISTED, LISTED, LISTED, LISTED],
    ["open-connection", PERSON, PERSON, PERSON, PERSON],
    ["read-account", PERSON, PERSON, NOBODY, PERSON],
    ["sign-others-out", PERSON, PERSON, NOBODY, PERSON],
    ["change-ways-in", NOBODY, "desktop", NOBODY, NOBODY],
    ["sync-profile", "desktop device computer", "desktop device computer", NOBODY, NOBODY],
    ["sync-thread-settings", NOBODY, LISTED, NOBODY, NOBODY],
    ["ask-share-pass", LISTED, LISTED, NOBODY, NOBODY],
    ["take-copy", PERSON, PERSON, NOBODY, PERSON],
  ];
  it.each(rows)(
    "%s: only what its role may, and next to nothing while it waits",
    (act, noList, isIn, waiting, waitingAndProven) => {
      const who = (standing: "no-list" | "in" | "waiting", proven: boolean) =>
        (["desktop", "device", "computer"] satisfies ReadonlyArray<ConnectRole>)
          .filter((role) => connectSignInMay({ role, standing, proven, act }))
          .join(" ");
      expect(who("no-list", false)).toBe(noList);
      expect(who("in", false)).toBe(isIn);
      expect(who("waiting", false)).toBe(waiting);
      expect(who("waiting", true)).toBe(waitingAndProven);
      // Showing who they are adds nothing where nobody has to wait.
      expect(who("no-list", true)).toBe(noList);
      expect(who("in", true)).toBe(isIn);
    },
  );

  describe("about the end of its account", () => {
    const phone = {
      role: "device",
      standing: "no-list",
      isAnythingLeft: false,
      wasOnEveryList: true,
      mayDeleteEach: false,
      proven: false,
    } as const;
    const desktop = { ...phone, role: "desktop", standing: "in", mayDeleteEach: true } as const;
    const left = { isAnythingLeft: true, wasOnEveryList: false, mayDeleteEach: false } as const;

    it.each([
      ["a computer that could delete all of it by itself", desktop, "now"],
      ["a computer where another left something it has no right to", { ...desktop, ...left }, "no"],
      [
        "a computer that was there all along, without that right",
        { ...desktop, ...left, wasOnEveryList: true },
        "later",
      ],
      ["an app where nobody has a computer and nothing was left", phone, "now"],
      [
        "an app where nobody has a computer any more, and something was left",
        { ...phone, ...left },
        "no",
      ],
      ["a phone beside a computer", { ...phone, standing: "in" }, "later"],
      ["a phone that came later than what is there", { ...phone, standing: "in", ...left }, "no"],
      ["one that waits", { ...phone, standing: "waiting" }, "no"],
      [
        "one that waits and showed who the person is",
        { ...phone, standing: "waiting", proven: true },
        "later",
      ],
      ["a computer without a window", { ...desktop, role: "computer", proven: true }, "no"],
    ] as const)("%s", (_who, asking, may) => {
      expect(connectMayLeave(asking)).toBe(may);
    });
  });

  it("asks again after 90 days unused", () => {
    const day = 86_400_000;
    expect(connectEntryIsIdle(0, 90 * day)).toBe(false);
    expect(connectEntryIsIdle(0, 90 * day + 1)).toBe(true);
  });
});

describe("a provider's answer", () => {
  const identity = {
    issuer: "https://id.example.com",
    subject: "1",
    email: "a@example.com",
    emailVerified: true,
  };
  const unlinked = {
    identity,
    linked: undefined,
    emailListed: true,
    emailHasAccount: false,
  };

  it("starts an account only for a verified address on the list", () => {
    expect(decideConnectProviderSignIn(unlinked)).toEqual({
      status: "new-account",
      email: "a@example.com",
    });
    const refused = { status: "refused", kind: "provider-refused" };
    expect(decideConnectProviderSignIn({ ...unlinked, emailListed: false })).toEqual(refused);
    expect(
      decideConnectProviderSignIn({ ...unlinked, identity: { ...identity, emailVerified: false } }),
    ).toEqual(refused);
  });

  it("never matches an existing account by its email address", () => {
    expect(decideConnectProviderSignIn({ ...unlinked, emailHasAccount: true })).toEqual({
      status: "refused",
      kind: "provider-not-linked",
    });
  });

  it("follows the link, whatever address the provider states now", () => {
    const linked = { accountId: "one", addressListed: true };
    expect(
      decideConnectProviderSignIn({
        ...unlinked,
        linked,
        emailListed: false,
        identity: { ...identity, email: "moved@example.com", emailVerified: false },
      }),
    ).toEqual({ status: "sign-in", accountId: "one" });
    expect(
      decideConnectProviderSignIn({ ...unlinked, linked: { ...linked, addressListed: false } }),
    ).toEqual({ status: "refused", kind: "provider-refused" });
  });
});

describe("a share pass", () => {
  it("lasts at most five minutes", () => {
    const facts = { shareId: "s".repeat(22), expiresAt: 300_000 };
    const signature = "h".repeat(43);
    expect(parseConnectSharePass(formatConnectSharePass(facts, signature))).toEqual({
      ...facts,
      signature,
    });
    expect(connectSharePassPayload({ ...facts, shareOrigin: "https://share.example.com" })).toBe(
      `octant/connect-share-pass/v1|https://share.example.com|${facts.shareId}|300000`,
    );
    expect(parseConnectSharePass(`v1.300000.${signature}`)).toBeUndefined();
    expect(connectSharePassIsTimely(300_000, 0)).toBe(true);
    expect(connectSharePassIsTimely(300_000, 300_000)).toBe(false);
    expect(connectSharePassIsTimely(300_001, 0)).toBe(false);
  });

  it("says what the account's links may be, and signs that too", () => {
    const [shareId, mark, signature] = ["s".repeat(22), "m".repeat(43), "h".repeat(43)];
    const limits = { mark, mostLinks: 5, mostDays: Infinity };
    const facts = { shareId, expiresAt: 300_000, limits };
    const pass = formatConnectSharePass(facts, signature);
    expect(pass).toBe(`v2.${shareId}.300000.${mark}.5.none.${signature}`);
    expect(parseConnectSharePass(pass)).toEqual({ ...facts, signature });
    expect(connectSharePassPayload({ ...facts, shareOrigin: "https://share.example.com" })).toBe(
      `octant/connect-share-pass/v2|https://share.example.com|${shareId}|300000|${mark}|5|none`,
    );
    for (const wrong of [
      pass.replace("v2", "v1"),
      pass.replace(".5.none", ""),
      pass.replace(".5.", ".0."),
      pass.replace(".5.", ".-5."),
      pass.replace("none", "never"),
      `${pass}.`,
    ]) {
      expect(parseConnectSharePass(wrong)).toBeUndefined();
    }
  });
});

describe("the end of an account's links", () => {
  it("is asked for one account, at one service, for a short time", () => {
    const mark = "m".repeat(43);
    const asked = { shareOrigin: "https://share.example.com", mark, expiresAt: 300_000 };
    // It can be taken for no pass, whose text begins otherwise.
    expect(connectShareEndPayload(asked)).toBe(
      `octant/connect-share-end/v1|https://share.example.com|${mark}|300000`,
    );
  });
});

describe("a page a service asks to have opened", () => {
  it("is its own, and holds nothing a terminal would act on", () => {
    const address = "https://octant.example.com";
    expect(connectPageIsOwn(address, `${address}/sign-in/provider?request=1`)).toBe(true);
    for (const wrong of [
      "https://octant.example.com.example.net/sign-in",
      `${address}/\u001b]52;c;eA==\u0007`,
      `${address}/a b`,
      `${address}/${"a".repeat(3_000)}`,
    ]) {
      expect(connectPageIsOwn(address, wrong)).toBe(false);
    }
  });
});

describe("the link that brings the browser's answer to the phone", () => {
  const answer = { requestId: HOST, code: "aB3_-".repeat(6) + "xy" };

  it("reads back what it was made from", () => {
    const link = connectReturnLink(answer);
    expect(link).toBe(`octant://connect/return?request=${HOST}&code=${answer.code}`);
    expect(CONNECT_RETURN_CODE.test(answer.code)).toBe(true);
    expect(readConnectReturnLink(link)).toEqual(answer);
  });

  it("is no other link the app opens on, and none with anything added", () => {
    const link = connectReturnLink(answer);
    for (const wrong of [
      "",
      "octant://new-thread",
      "octant://new-chat",
      `octant://connect/return?code=${answer.code}&request=${HOST}`,
      `${link}&more=1`,
      `${link}#x`,
      `${link}\n`,
      ` ${link}`,
      link.slice(0, -1),
      link.replace("octant:", "https:"),
      link.replace("connect/return", "connect/return/"),
      link.replace(HOST, "one"),
      connectReturnLink({ ...answer, code: "42".repeat(4) }),
    ]) {
      expect(readConnectReturnLink(wrong)).toBeUndefined();
    }
  });
});

describe("a name on the list", () => {
  it("keeps what a person reads and drops what could hide", () => {
    expect(connectNameFrom("Studio\u202e\u0000 Mac", "Computer")).toBe("Studio   Mac");
    expect(connectNameFrom("Studio-Mac.local", "Computer")).toBe("Studio-Mac");
    expect(connectNameFrom(" \u200b ", "Computer")).toBe("Computer");
    expect(connectNameFrom("🖥".repeat(200), "Computer")).toMatch(/^(?:🖥)+$/u);
    expect(connectNameFrom("a".repeat(500), "Computer").length).toBe(CONNECT_NAME_MAX_CHARACTERS);
  });

  it("gives way to what the thing is until its owner was accepted, whatever it says", () => {
    const entry = { name: "Mac, code \u01a791 500", platform: "macos" } as const;
    expect(connectNameBeforeAccepted(entry)).toBe("Mac");
    expect(connectNameBeforeAccepted({ platform: "ios" })).toBe("iPhone or iPad");
  });
});

describe("thread settings across computers", () => {
  const mine = connectThreadSettingsOf(defaultShellSettings());
  const archive = connectThreadSettingsPart(mine, "archive");
  const edited = { group: "archive", completedThreadArchiveAfterDays: null } as const;
  const synced = { revision: 3, settings: archive };

  it("keeps only shared rules, including disabled triggers and the older quiet compaction choice", () => {
    const local = {
      ...defaultShellSettings(),
      putAwayThreadsWhenDone: false,
      threadSettleRules: {
        whenMarkedDone: false,
        whenFinishedReport: false,
        keepWithOpenPullRequest: true,
      },
      claudeCacheCompaction: true,
      claudeChrome: true,
      providerSelfUpdate: true,
      accountCompaction: { one: { backgroundCompaction: true } },
    };
    const shared = connectThreadSettingsOf(local);
    expect(shared).toEqual({
      ...mine,
      putAwayThreadsWhenDone: false,
      threadSettleRules: {
        whenMarkedDone: false,
        whenFinishedReport: false,
        whenPullRequestMerges: true,
        whenPullRequestClosesUnmerged: true,
        keepWithOpenPullRequest: true,
      },
      claudeQuietCompaction: "before-cache-expiry",
    });
    expect(sameConnectThreadSettings(local, shared)).toBe(true);
  });

  it("does not ask to reconcile two copies that differ only in retired settle switches", () => {
    const old = {
      ...mine,
      threadSettleRules: {
        ...mine.threadSettleRules,
        whenMarkedDone: false,
        whenFinishedReport: false,
      },
    };
    const here = connectThreadSettingsPart(mine, "settle");
    const there = connectThreadSettingsPart(old, "settle");
    expect(sameConnectThreadSettings(mine, old)).toBe(true);
    expect(sameThreadSettingsPart(here, there)).toBe(true);
    expect(connectThreadSettingsText("list", 3, there)).not.toBe(
      connectThreadSettingsText("list", 3, here),
    );
    expect(
      decideConnectThreadSettingsStep({
        mine: here,
        synced: undefined,
        theirs: { revision: 3, settings: there },
      }),
    ).toBe("take");
    expect(
      sameConnectThreadSettings(mine, {
        ...old,
        threadSettleRules: { ...old.threadSettleRules, whenPullRequestMerges: false },
      }),
    ).toBe(false);
  });

  it("writes only selected groups and leaves unselected local choices untouched", () => {
    const settle = connectThreadSettingsPart(mine, "settle");
    const limits = connectThreadSettingsPart(mine, "limits");
    const compaction = connectThreadSettingsPart(mine, "compaction");
    expect(connectThreadSettingsPatch([settle, archive, limits, compaction])).toEqual(mine);
    expect(connectThreadSettingsPatch([settle, archive])).toEqual({
      putAwayThreadsWhenDone: mine.putAwayThreadsWhenDone,
      threadSettleRules: mine.threadSettleRules,
      completedThreadArchiveAfterDays: mine.completedThreadArchiveAfterDays,
    });
    expect(connectThreadSettingsPatch([limits])).toEqual({
      stalledTurnLimitMinutes: mine.stalledTurnLimitMinutes,
      fullAccessStalledTurnLimitMinutes: mine.fullAccessStalledTurnLimitMinutes,
      providerToolCallPauseLimitMinutes: mine.providerToolCallPauseLimitMinutes,
      backgroundSessionIdleLimitMinutes: mine.backgroundSessionIdleLimitMinutes,
    });
    const local = {
      ...defaultShellSettings(),
      backgroundCompaction: true,
      providerTelemetry: true,
    };
    const changed = { ...local, ...connectThreadSettingsPatch([edited]) };
    expect(changed).toEqual({ ...local, completedThreadArchiveAfterDays: null });
    expect(sameThreadSettingsPart(settle, connectThreadSettingsPart(changed, "settle"))).toBe(true);
    expect(
      sameThreadSettingsPart(compaction, connectThreadSettingsPart(changed, "compaction")),
    ).toBe(false);
  });

  it("signs a normalized group for the accepted list and that group's revision", () => {
    const compact = {
      group: "settle",
      putAwayThreadsWhenDone: false,
      threadSettleRules: {},
    } as const;
    const explicit = connectThreadSettingsPart({ ...mine, ...compact }, "settle");
    expect(sameThreadSettingsPart(compact, explicit)).toBe(true);
    expect(connectThreadSettingsText("list", 3, compact)).toBe(
      connectThreadSettingsText("list", 3, explicit),
    );
    const text = connectThreadSettingsText("list", 3, edited);
    expect(text).toBe(
      'octant/connect-thread-settings/v2|list|3|archive|{"completedThreadArchiveAfterDays":null}',
    );
    expect(connectThreadSettingsText("other", 3, edited)).not.toBe(text);
    expect(connectThreadSettingsText("list", 4, edited)).not.toBe(text);
    expect(connectThreadSettingsText("list", 3, archive)).not.toBe(text);
  });

  it("seeds a new group and refuses to republish a previously synced group that disappeared", () => {
    expect(
      decideConnectThreadSettingsStep({ mine: archive, synced: undefined, theirs: undefined }),
    ).toBe("send");
    expect(decideConnectThreadSettingsStep({ mine: edited, synced, theirs: undefined })).toBe(
      "stop",
    );
    expect(
      decideConnectThreadSettingsStep({ mine: archive, synced: undefined, theirs: synced }),
    ).toBe("take");
    expect(
      decideConnectThreadSettingsStep({ mine: edited, synced: undefined, theirs: synced }),
    ).toBe("ask");
  });

  it("tracks changes to this group independently and asks when both sides diverge", () => {
    const newer = { revision: 4, settings: edited };
    expect(decideConnectThreadSettingsStep({ mine: archive, synced, theirs: synced })).toBe(
      "nothing",
    );
    expect(decideConnectThreadSettingsStep({ mine: edited, synced, theirs: synced })).toBe("send");
    expect(decideConnectThreadSettingsStep({ mine: archive, synced, theirs: newer })).toBe("take");
    expect(decideConnectThreadSettingsStep({ mine: edited, synced, theirs: newer })).toBe("take");
    expect(
      decideConnectThreadSettingsStep({
        mine: { ...edited, completedThreadArchiveAfterDays: 30 },
        synced,
        theirs: newer,
      }),
    ).toBe("ask");
  });

  it("asks about differing settings even at the same revision after a restore", () => {
    for (const revision of [2, 3]) {
      const theirs = { revision, settings: edited };
      expect(decideConnectThreadSettingsStep({ mine: archive, synced, theirs })).toBe("ask");
      expect(decideConnectThreadSettingsStep({ mine: edited, synced, theirs })).toBe("take");
    }
  });
});

describe("a profile meeting Connect's copy", () => {
  const empty: UserProfile = { accent: "indigo", avatar: { kind: "initials" } };
  const mine: UserProfile = { ...empty, displayName: "Ada" };
  const theirs: UserProfile = { ...empty, displayName: "Ada L" };

  it("overwrites neither side the first time", () => {
    expect(
      decideConnectProfileStep({
        mine,
        synced: undefined,
        theirs: { revision: 3, profile: theirs },
      }),
    ).toEqual({ kind: "ask", theirs, revision: 3 });
  });

  it("fills an empty side without asking", () => {
    expect(
      decideConnectProfileStep({
        mine: empty,
        synced: undefined,
        theirs: { revision: 3, profile: theirs },
      }),
    ).toEqual({ kind: "take", profile: theirs, revision: 3 });
    expect(
      decideConnectProfileStep({
        mine,
        synced: undefined,
        theirs: { revision: 0, profile: undefined },
      }),
    ).toEqual({ kind: "send", baseRevision: 0 });
  });

  it("carries the one side that changed, and asks when both did", () => {
    const synced = { revision: 3, profile: theirs };
    expect(
      decideConnectProfileStep({ mine, synced, theirs: { revision: 3, profile: theirs } }),
    ).toEqual({ kind: "send", baseRevision: 3 });
    const newer = { ...theirs, accent: "teal" } as const;
    expect(
      decideConnectProfileStep({ mine: theirs, synced, theirs: { revision: 4, profile: newer } }),
    ).toEqual({ kind: "take", profile: newer, revision: 4 });
    expect(
      decideConnectProfileStep({ mine, synced, theirs: { revision: 4, profile: newer } }),
    ).toEqual({ kind: "ask", theirs: newer, revision: 4 });
  });

  it("lets a copy from a restored backup take nothing back unasked", () => {
    const synced = { revision: 7, profile: mine };
    expect(
      decideConnectProfileStep({ mine, synced, theirs: { revision: 5, profile: theirs } }),
    ).toEqual({ kind: "ask", theirs, revision: 5 });
    expect(
      decideConnectProfileStep({ mine, synced, theirs: { revision: 5, profile: mine } }),
    ).toEqual({ kind: "take", profile: mine, revision: 5 });
  });

  it("does not bring back a copy the person deleted", () => {
    expect(
      decideConnectProfileStep({
        mine,
        synced: { revision: 3, profile: mine },
        theirs: { revision: 4, profile: undefined },
      }),
    ).toEqual({ kind: "stop" });
  });
});

describe("room on a carried connection", () => {
  it("sends one window ahead and no further", () => {
    const sending = new ConnectSendWindow();
    sending.spend(CONNECT_CARRY_WINDOW_BYTES);
    expect(sending.room).toBe(0);
    expect(sending.returned(CONNECT_CARRY_WINDOW_BYTES / 4)).toBe(true);
    expect(sending.room).toBe(CONNECT_CARRY_WINDOW_BYTES / 4);
    expect(sending.returned(CONNECT_CARRY_WINDOW_BYTES)).toBe(false);
  });

  it("returns room in quarters and notices a sender that ignores it", () => {
    const receiving = new ConnectReceiveWindow();
    expect(receiving.arrived(CONNECT_CARRY_WINDOW_BYTES)).toBe(true);
    expect(receiving.arrived(1)).toBe(false);
    expect(receiving.consumed(100)).toBe(0);
    expect(receiving.consumed(CONNECT_CARRY_WINDOW_BYTES / 4)).toBe(
      CONNECT_CARRY_WINDOW_BYTES / 4 + 100,
    );
  });
});

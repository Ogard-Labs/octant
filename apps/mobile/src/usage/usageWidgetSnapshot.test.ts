import { describe, expect, it } from "vitest";
import type { MobileUsageAccount } from "@octant/client-runtime";
import { buildUsageWidgetSnapshot, looksLikeEmailAddress } from "./usageWidgetSnapshot";

describe("looksLikeEmailAddress", () => {
  it.each([
    "me@example.com",
    "Work (me@example.com)",
    "first.last+tag@mail.example.co.uk",
    "Personal – ME@EXAMPLE.ORG",
    "me@exämple.de",
    "me＠example.com",
    "@example.com",
  ])("treats %j as an email address", (label) => {
    expect(looksLikeEmailAddress(label)).toBe(true);
  });

  it.each(["@handle", "Work", "Codex (team)", "me@localhost", "a @ b", "me@example.", ""])(
    "does not treat %j as an email address",
    (label) => {
      expect(looksLikeEmailAddress(label)).toBe(false);
    },
  );
});

const resetsAt = "2026-12-14T18:00:00.000Z";

function accounts(): ReadonlyArray<MobileUsageAccount> {
  return [
    {
      providerInstanceId: "acct-typed",
      state: "windows",
      rows: [
        { window: "five-hour", name: "5-hour", usedPercent: 42, level: "ok", resetsAt },
        { window: "weekly", name: "Weekly", usedPercent: 100, level: "spent" },
      ],
    },
    {
      providerInstanceId: "acct-email",
      state: "windows",
      rows: [{ window: "five-hour", name: "5-hour", usedPercent: 85, level: "near" }],
    },
    {
      providerInstanceId: "acct-failed",
      state: "failed",
      message: "The provider did not answer.",
      staleRows: [{ window: "weekly", name: "Weekly", usedPercent: 10, level: "ok", old: true }],
    },
    { providerInstanceId: "acct-none", state: "unavailable", reason: "Not set up." },
  ];
}

describe("buildUsageWidgetSnapshot", () => {
  it("holds only the computer label, provider, typed label, and each window in words", () => {
    const snapshot = buildUsageWidgetSnapshot({
      updatedAt: new Date("2026-12-14T12:00:00.000Z"),
      computers: [
        {
          label: "Studio Mac",
          accounts: accounts(),
          names: new Map([
            ["acct-typed", { displayName: "Work", driverKind: "codex" }],
            ["acct-email", { displayName: "Personal (me@example.com)", driverKind: "claude" }],
            ["acct-failed", { displayName: "Codex", driverKind: "codex" }],
          ]),
        },
      ],
    });

    expect(snapshot).toEqual({
      version: 1,
      updatedAt: "2026-12-14T12:00:00.000Z",
      computers: [
        {
          label: "Studio Mac",
          accounts: [
            {
              provider: "Codex",
              label: "Work",
              windows: [
                { name: "5-hour", share: "42% used", fraction: 0.42, resetsAt },
                { name: "Weekly", share: "Limit reached", fraction: 1 },
              ],
            },
            {
              provider: "Claude Code",
              windows: [{ name: "5-hour", share: "85% used", fraction: 0.85 }],
            },
            {
              provider: "Codex",
              windows: [{ name: "Weekly (old)", share: "10% used", fraction: 0.1 }],
            },
          ],
        },
      ],
    });
  });

  it("never lets an email-like label, an account id, or a plan id into the written text", () => {
    const json = JSON.stringify(
      buildUsageWidgetSnapshot({
        updatedAt: new Date("2026-12-14T12:00:00.000Z"),
        computers: [
          {
            label: "me@studio.example",
            accounts: accounts(),
            names: new Map([
              ["acct-typed", { displayName: "first.last@corp.example", driverKind: "codex" }],
              ["acct-email", { displayName: "Team me＠example.com", driverKind: "claude" }],
            ]),
          },
        ],
      }),
    );
    expect(json).not.toMatch(/[@＠]/u);
    expect(json).toContain("Your computer");
    expect(json).not.toContain("acct-");
    expect(json).not.toContain("five-hour");
    expect(json).not.toContain("weekly");
  });

  it("names an account of a kind this app does not know neutrally", () => {
    const snapshot = buildUsageWidgetSnapshot({
      updatedAt: new Date("2026-12-14T12:00:00.000Z"),
      computers: [
        {
          label: "Studio Mac",
          accounts: accounts().slice(0, 1),
          names: new Map([["acct-typed", { displayName: "Work", driverKind: "future-kind" }]]),
        },
      ],
    });
    expect(snapshot.computers[0]?.accounts[0]?.provider).toBe("Provider account");
  });
});

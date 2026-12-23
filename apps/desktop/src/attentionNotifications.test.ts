import { describe, expect, it } from "vitest";
import {
  ATTENTION_BADGE_LIMIT,
  ATTENTION_NOTIFICATION_BODY_LIMIT,
  attentionBadgeLabel,
  attentionNotificationPresentation,
  decodeAttentionBadgeCount,
  decodeAttentionNotificationRequest,
} from "./attentionNotifications";

describe("attention notifications", () => {
  it("masks the complete title and detail before the notification limits split them", () => {
    const name = "a".repeat(110);
    const input = {
      reason: "approval-required",
      threadTitle: `Check ${name}@example.com`,
      detail: "Tell Sam about token=private-value on 10.0.0.8",
      silent: true,
    };
    const request = decodeAttentionNotificationRequest(input, {
      enabled: true,
      identities: ["Sam"],
    });
    expect(attentionNotificationPresentation(request)).toEqual({
      title: "Approval needed",
      body: "Check •••• — Tell •••• about •••• on ••••",
      silent: true,
    });
    expect(decodeAttentionNotificationRequest(input, { enabled: false })).toEqual(
      decodeAttentionNotificationRequest(input),
    );
    expect(input.detail).toContain("private-value");
  });

  it("uses only the local display choice and still rejects a blank title", () => {
    const request = { reason: "turn-finished", threadTitle: "Build on 192.0.2.9", enabled: true };
    expect(decodeAttentionNotificationRequest(request).threadTitle).toBe(request.threadTitle);
    expect(() =>
      decodeAttentionNotificationRequest(
        { ...request, threadTitle: " ".repeat(300) },
        { enabled: true },
      ),
    ).toThrow();
    expect(
      decodeAttentionNotificationRequest(
        { ...request, threadTitle: "x".repeat(132_000), detail: "Ada   Smith" },
        { enabled: true, identities: ["Ada", "Ada Smith"] },
      ),
    ).toMatchObject({ threadTitle: "••••", detail: "••••" });
  });

  it("names the reason in the title and the thread in the body", () => {
    expect(
      attentionNotificationPresentation({
        reason: "approval-required",
        threadTitle: "Fix the diff pane",
        detail: "Run bun run verify",
      }),
    ).toEqual({
      title: "Approval needed",
      body: "Fix the diff pane — Run bun run verify",
      silent: false,
    });
  });

  it("stays silent for a finished turn and audible for a blocked one", () => {
    const finished = attentionNotificationPresentation({
      reason: "turn-finished",
      threadTitle: "Fix the diff pane",
    });
    const asked = attentionNotificationPresentation({
      reason: "question-asked",
      threadTitle: "Fix the diff pane",
    });
    expect(finished).toEqual({
      title: "Turn finished",
      body: "Fix the diff pane",
      silent: true,
    });
    expect(asked.silent).toBe(false);
  });

  it("announces a due follow-up quietly, with the dated line in the body", () => {
    expect(
      attentionNotificationPresentation({
        reason: "follow-up-due",
        threadTitle: "Renewal prep",
        detail: "Overdue 2026-07-20 — Offer v2 signature window closed",
      }),
    ).toEqual({
      title: "Follow-up due",
      body: "Renewal prep — Overdue 2026-07-20 — Offer v2 signature window closed",
      silent: true,
    });
  });

  it("names a failed turn and a usage-limit stop in the title, quietly", () => {
    expect(
      attentionNotificationPresentation({ reason: "turn-failed", threadTitle: "Port the parser" }),
    ).toEqual({ title: "Turn failed", body: "Port the parser", silent: true });
    expect(
      attentionNotificationPresentation({
        reason: "usage-limited",
        threadTitle: "Port the parser",
        detail: "Resets in 2 hours",
      }),
    ).toEqual({
      title: "Usage limit reached",
      body: "Port the parser — Resets in 2 hours",
      silent: true,
    });
    expect(
      decodeAttentionNotificationRequest({ reason: "usage-limited", threadTitle: "Parser" }),
    ).toEqual({ reason: "usage-limited", threadTitle: "Parser" });
  });

  it("shows any banner silently when asked, and keeps today's sound when not asked", () => {
    const asked = decodeAttentionNotificationRequest({
      reason: "approval-required",
      threadTitle: "Fix the diff pane",
      silent: true,
    });
    expect(asked).toEqual({
      reason: "approval-required",
      threadTitle: "Fix the diff pane",
      silent: true,
    });
    expect(attentionNotificationPresentation(asked).silent).toBe(true);
    expect(
      attentionNotificationPresentation(
        decodeAttentionNotificationRequest({
          reason: "approval-required",
          threadTitle: "Fix the diff pane",
        }),
      ).silent,
    ).toBe(false);
    expect(() =>
      decodeAttentionNotificationRequest({
        reason: "turn-finished",
        threadTitle: "Fix the diff pane",
        silent: false,
      }),
    ).toThrow();
  });

  it("clamps an oversized body so the native banner stays readable", () => {
    const body = attentionNotificationPresentation({
      reason: "turn-finished",
      threadTitle: "x".repeat(1_000),
    }).body;
    expect(body.length).toBe(ATTENTION_NOTIFICATION_BODY_LIMIT);
    expect(body.endsWith("…")).toBe(true);
  });

  it("rejects a request the renderer did not shape correctly", () => {
    expect(() => decodeAttentionNotificationRequest(undefined)).toThrow();
    expect(() =>
      decodeAttentionNotificationRequest({ reason: "nope", threadTitle: "a" }),
    ).toThrow();
    expect(() =>
      decodeAttentionNotificationRequest({ reason: "turn-finished", threadTitle: "   " }),
    ).toThrow();
    expect(
      decodeAttentionNotificationRequest({
        reason: "turn-finished",
        threadTitle: " Fix\nthe pane ",
        detail: 7,
      }),
    ).toEqual({ reason: "turn-finished", threadTitle: "Fix the pane" });
  });

  it("renders the dock badge, clearing at zero and capping the high end", () => {
    expect(attentionBadgeLabel(0)).toBe("");
    expect(attentionBadgeLabel(3)).toBe("3");
    expect(attentionBadgeLabel(ATTENTION_BADGE_LIMIT + 1)).toBe(`${ATTENTION_BADGE_LIMIT}+`);
  });

  it("normalises a badge count and rejects a non-numeric one", () => {
    expect(decodeAttentionBadgeCount(-4)).toBe(0);
    expect(decodeAttentionBadgeCount(2.7)).toBe(2);
    expect(() => decodeAttentionBadgeCount("2")).toThrow();
    expect(() => decodeAttentionBadgeCount(Number.NaN)).toThrow();
  });
});

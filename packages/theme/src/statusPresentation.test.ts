import { describe, expect, it } from "vitest";
import {
  ASK_PRESENTATION,
  CHECK_PRESENTATION,
  DIFF_MARK_PRESENTATION,
  PULL_REQUEST_PRESENTATION,
  REVIEW_PRESENTATION,
  STATUS_GLYPHS,
  STATUS_TONES,
  STATUS_TONE_ROLE,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "./statusPresentation";
import { isKnownThemeTokenRole } from "./tokens";

const TABLES: ReadonlyArray<readonly [string, Readonly<Record<string, StatusPresentation>>]> = [
  ["thread", THREAD_STATUS_PRESENTATION],
  ["ask", ASK_PRESENTATION],
  ["pull request", PULL_REQUEST_PRESENTATION],
  ["check", CHECK_PRESENTATION],
  ["review", REVIEW_PRESENTATION],
  ["diff mark", DIFF_MARK_PRESENTATION],
];

describe("status presentation", () => {
  it("gives every state exactly one known tone, one known glyph and a word", () => {
    for (const [table, entries] of TABLES) {
      for (const [state, entry] of Object.entries(entries)) {
        expect(Object.keys(entry).toSorted(), `${table} ${state}`).toEqual([
          "glyph",
          "label",
          "tone",
        ]);
        expect(STATUS_TONES, `${table} ${state}`).toContain(entry.tone);
        expect(STATUS_GLYPHS, `${table} ${state}`).toContain(entry.glyph);
        expect(entry.label.trim(), `${table} ${state}`).not.toBe("");
      }
    }
  });

  it("colours every tone with a theme role the theme defines", () => {
    for (const tone of STATUS_TONES) {
      expect(isKnownThemeTokenRole(STATUS_TONE_ROLE[tone]), tone).toBe(true);
    }
    expect(STATUS_TONE_ROLE).toEqual({
      held: "warning-text",
      progress: "palette-blue",
      positive: "success-text",
      negative: "danger-text",
      neutral: "text-muted",
    });
  });

  it("holds amber for what waits on the person and blue for work under way", () => {
    expect(THREAD_STATUS_PRESENTATION.working.tone).toBe("progress");
    expect(THREAD_STATUS_PRESENTATION.attention.tone).toBe("held");
    expect(THREAD_STATUS_PRESENTATION.limited.tone).toBe("held");
    expect(ASK_PRESENTATION.approval.tone).toBe("held");
    expect(ASK_PRESENTATION["user-input"].tone).toBe("held");
    expect(CHECK_PRESENTATION.pending.tone).toBe("progress");
  });

  it("reads failures and requested changes as negative, passes and approvals as positive", () => {
    expect(CHECK_PRESENTATION.failing.tone).toBe("negative");
    expect(REVIEW_PRESENTATION["changes-requested"].tone).toBe("negative");
    expect(CHECK_PRESENTATION.passing.tone).toBe("positive");
    expect(REVIEW_PRESENTATION.approved.tone).toBe("positive");
  });

  it("keeps drafts, reviews under way, modified and renamed files neutral", () => {
    expect(PULL_REQUEST_PRESENTATION.draft.tone).toBe("neutral");
    expect(REVIEW_PRESENTATION.draft.tone).toBe("neutral");
    expect(REVIEW_PRESENTATION.pending.tone).toBe("neutral");
    expect(DIFF_MARK_PRESENTATION.modified.tone).toBe("neutral");
    expect(DIFF_MARK_PRESENTATION.renamed.tone).toBe("neutral");
  });

  it("spends amber only on a state that waits on the person", () => {
    const held = TABLES.flatMap(([table, entries]) =>
      Object.entries(entries)
        .filter(([, entry]) => entry.tone === "held")
        .map(([state]) => `${table} ${state}`),
    );
    expect(held.toSorted()).toEqual(
      ["ask approval", "ask user-input", "thread attention", "thread limited"].toSorted(),
    );
  });
});

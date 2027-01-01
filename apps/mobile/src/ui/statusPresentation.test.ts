import { contrastRatio } from "@octant/theme";
import { mixHex } from "@octant/theme/contrast";
import { STATUS_GLYPHS, STATUS_TONES } from "@octant/theme/status-presentation";
import { describe, expect, it } from "vitest";
import { colorsForScheme, darkColors, lightColors } from "../../design-system/tokens";
import { githubIssueState, linearIssueState } from "../issues/issuePresentation";
import {
  forgeStatusInk,
  forgeWordInk,
  issueStateInk,
  pullRequestStateInk,
  STATUS_GLYPH_ICONS,
  stateWordInk,
  statusInk,
  trackerMentionInk,
} from "./statusPresentation";
import { isStateDots } from "./dotMarks";
import { SYSTEM_SYMBOLS } from "./symbols";

describe("a state's ink on the phone", () => {
  it("draws each tone in the ink the desktop gives it, and ember only for a wait on the person", () => {
    for (const colors of [lightColors, darkColors]) {
      expect(statusInk("held", colors)).toBe(colors.warning);
      expect(statusInk("progress", colors)).toBe(colors.textSecondary);
      expect(statusInk("positive", colors)).toBe(colors.success);
      expect(statusInk("negative", colors)).toBe(colors.danger);
      expect(statusInk("neutral", colors)).toBe(colors.textTertiary);
      for (const tone of STATUS_TONES)
        if (tone !== "held") expect(statusInk(tone, colors)).not.toBe(colors.warning);
    }
  });

  it("colours a state's word only where something waits for the person or went wrong", () => {
    for (const colors of [lightColors, darkColors]) {
      expect(stateWordInk("held", colors)).toBe(colors.warning);
      expect(stateWordInk("negative", colors)).toBe(colors.danger);
      expect(forgeWordInk("negative", colors)).toBe(colors.forgeClosed);
      for (const tone of ["progress", "positive", "neutral"] as const) {
        expect(stateWordInk(tone, colors)).toBe(colors.textSecondary);
        expect(forgeWordInk(tone, colors)).toBe(colors.textSecondary);
      }
    }
  });

  it("colours a pull request by its state in the host's colours, never in ember", () => {
    for (const colors of [lightColors, darkColors]) {
      expect(pullRequestStateInk("open", colors)).toBe(colors.forgeOpen);
      expect(pullRequestStateInk("draft", colors)).toBe(colors.forgeMuted);
      expect(pullRequestStateInk("merged", colors)).toBe(colors.forgeMerged);
      expect(pullRequestStateInk("closed", colors)).toBe(colors.forgeClosed);
    }
  });

  it("matches issue and PR references, badges and composer matches in both styles", () => {
    for (const colors of [
      lightColors,
      darkColors,
      colorsForScheme("light", "mono"),
      colorsForScheme("dark", "mono"),
    ]) {
      for (const state of ["open", "draft", "closed", "merged"] as const) {
        expect(trackerMentionInk({ kind: "pull-request", state }, colors)).toBe(
          pullRequestStateInk(state, colors),
        );
      }
      expect(trackerMentionInk({ kind: "pull-request", state: "unavailable" }, colors)).toBe(
        colors.forgeMuted,
      );
      expect(trackerMentionInk({ kind: "linear-issue", state: "Custom queue" }, colors)).toBe(
        colors.forgeMuted,
      );
      for (const [type, name, ink] of [
        ["backlog", "Backlog", colors.forgeMuted],
        ["triage", "Triage", colors.forgeMuted],
        ["unstarted", "To Do", colors.forgeMuted],
        ["started", "In Progress", colors.forgeOpen],
        ["completed", "Done", colors.forgeMerged],
        ["canceled", "Canceled", colors.forgeMuted],
      ] as const) {
        expect(issueStateInk(linearIssueState({ type, name }), colors)).toBe(ink);
        expect(trackerMentionInk({ kind: "linear-issue", state: name }, colors)).toBe(ink);
      }
      for (const [stateReason, ink] of [
        [undefined, colors.forgeClosed],
        ["completed", colors.forgeMerged],
        ["not-planned", colors.forgeMuted],
        ["duplicate", colors.forgeMuted],
      ] as const) {
        expect(issueStateInk(githubIssueState({ state: "closed", stateReason }), colors)).toBe(ink);
      }
      expect(issueStateInk(githubIssueState({ state: "open" }), colors)).toBe(colors.forgeOpen);
      expect(forgeStatusInk("queued", colors)).toBe(colors.forgeQueued);
      expect(forgeStatusInk("progress", colors)).toBe(colors.forgeProgress);
      expect(forgeStatusInk("positive", colors)).toBe(colors.forgeOpen);
      expect(forgeStatusInk("negative", colors)).toBe(colors.forgeClosed);
      expect(forgeStatusInk("neutral", colors)).toBe(colors.forgeMuted);
      for (const ink of [
        colors.forgeQueued,
        colors.forgeOpen,
        colors.forgeMerged,
        colors.forgeClosed,
        colors.forgeProgress,
        colors.forgeMuted,
      ]) {
        for (const background of [
          colors.canvas,
          colors.sidebar,
          colors.surfaceSolid,
          colors.selection,
          mixHex(colors.canvas, ink, 0.14),
        ]) {
          expect(contrastRatio(ink, background), `${ink} on ${background}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    }
  });
});

describe("a state's glyph on the phone", () => {
  it("draws every still status glyph as a mark of dots, or as an icon the symbol table has", () => {
    for (const glyph of STATUS_GLYPHS) {
      // The spinner turns, so it is a mark of its own and no still icon.
      if (glyph === "spinner") continue;
      const icon = STATUS_GLYPH_ICONS[glyph];
      expect(isStateDots(icon) || Object.hasOwn(SYSTEM_SYMBOLS, icon), glyph).toBe(true);
    }
  });
});

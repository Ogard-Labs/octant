import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas-identity";
import type { CanvasSkillContribution } from "@octant/contracts/canvas-skill";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas-identity";
import {
  admitCanvasSkillContribution,
  canvasSkillLooksFromAdmitted,
  canvasSkillTemplatesFromAdmitted,
  filterCanvasSkillContributions,
  type CanvasSkillTrustFacts,
} from "./canvasSkillContributions";

const digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000";
const qualifiedId =
  `bundled:octant.bundled:report:${digest}` as CanvasSkillContribution["qualifiedId"];

const contribution: CanvasSkillContribution = {
  schemaVersion: 1,
  kind: "canvas-skill-contribution",
  qualifiedId,
  version: "1.2.0" as CanvasSkillContribution["version"],
  digest: digest as CanvasSkillContribution["digest"],
  sourceKind: "bundled",
  supportedSources: ["artifact"],
  layouts: [],
  presentationRules: [],
};

const trusted: CanvasSkillTrustFacts = {
  installed: true,
  trusted: true,
  desiredEnabled: true,
  effectiveState: { kind: "effective" },
};

describe("admitCanvasSkillContribution", () => {
  it("admits a trusted, enabled, effective skill contribution", () => {
    const result = admitCanvasSkillContribution({ contribution, facts: trusted });
    expect(result).toEqual({ kind: "admitted", contribution });
  });

  it("denies an installed but untrusted skill so installation never grants authority", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: { ...trusted, trusted: false },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "untrusted" });
  });

  it("denies a not-installed skill as untrusted", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: { ...trusted, installed: false },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "untrusted" });
  });

  it("denies a trusted but disabled skill so selection never grants authority", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: { ...trusted, desiredEnabled: false },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "not-enabled" });
  });

  it("denies a skill blocked by effective activation and surfaces the block reason", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: { ...trusted, effectiveState: { kind: "blocked", reason: "mode-prohibited" } },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "not-effective" });
    if (result.kind === "denied") expect(result.message).toContain("mode-prohibited");
  });

  it("denies when the expected qualified identity does not match", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: trusted,
      expected: {
        qualifiedId:
          `bundled:octant.bundled:other:${digest}` as CanvasSkillContribution["qualifiedId"],
      },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "identity-mismatch" });
  });

  it("denies when the expected digest does not match", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: trusted,
      expected: {
        digest:
          "sha256:1111111111111111111111111111111111111111111111111111111111111111" as CanvasSkillContribution["digest"],
      },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "identity-mismatch" });
  });

  it("denies when the expected package version does not match", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: trusted,
      expected: { version: "2.0.0" as never },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "version-mismatch" });
  });

  it("denies when a version is pinned but the contribution omits its version", () => {
    const { version: _version, ...unversioned } = contribution;
    const result = admitCanvasSkillContribution({
      contribution: unversioned as CanvasSkillContribution,
      facts: trusted,
      expected: { version: "1.2.0" as never },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "version-mismatch" });
  });

  it("checks identity before trust so a mismatch never reveals trust state", () => {
    const result = admitCanvasSkillContribution({
      contribution,
      facts: { ...trusted, trusted: false },
      expected: {
        qualifiedId:
          `bundled:octant.bundled:other:${digest}` as CanvasSkillContribution["qualifiedId"],
      },
    });
    expect(result).toMatchObject({ kind: "denied", denialCode: "identity-mismatch" });
  });

  it("filters a set down to only admitted contributions", () => {
    const admitted = filterCanvasSkillContributions([
      { contribution, facts: trusted },
      { contribution, facts: { ...trusted, trusted: false } },
    ]);
    expect(admitted).toEqual([contribution]);
  });
});

describe("looks and templates from admitted skills", () => {
  const brand = { "color-scheme": "light", "color-background": "#ffffff" };
  const look = (id: string, name: string) => ({ id, name, brand });
  const template = (id: string) => ({
    id,
    title: id,
    schemaVersion: 36,
    blocks: [{ blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: id }],
  });
  const offering: CanvasSkillContribution = {
    ...contribution,
    looks: [look("harbour", "Harbour"), look("quiet", "Quiet copy"), look("faint", "Faint")],
    templates: [template("brief"), template("audit-report")],
  };
  const options = {
    reservedIds: ["quiet", "audit-report"],
    perSkill: 8,
    max: 32,
    accept: (item: { readonly id: string }) => (String(item.id) === "faint" ? undefined : item.id),
  };

  it("offers what a trusted, enabled, effective skill offers, past the presets and the checks", () => {
    const looks = canvasSkillLooksFromAdmitted(
      [{ contribution: offering, facts: trusted }],
      options,
    );
    expect(looks.offered.map((offer) => offer.accepted)).toEqual(["harbour"]);
    expect(looks.offered[0]?.contribution.qualifiedId).toBe(qualifiedId);
    expect(looks.leftOut).toEqual([
      { qualifiedId, index: 1, id: "quiet", reason: "reserved" },
      { qualifiedId, index: 2, id: "faint", reason: "failed-checks" },
    ]);
    const templates = canvasSkillTemplatesFromAdmitted(
      [{ contribution: offering, facts: trusted }],
      options,
    );
    expect(templates.offered.map((offer) => offer.accepted)).toEqual(["brief"]);
    expect(templates.leftOut).toEqual([
      { qualifiedId, index: 1, id: "audit-report", reason: "reserved" },
    ]);
  });

  it("offers nothing from a skill that is untrusted, not enabled, not effective, or scoped", () => {
    for (const candidate of [
      { contribution: offering, facts: { ...trusted, trusted: false } },
      { contribution: offering, facts: { ...trusted, installed: false } },
      { contribution: offering, facts: { ...trusted, desiredEnabled: false } },
      {
        contribution: offering,
        facts: {
          ...trusted,
          effectiveState: { kind: "blocked", reason: "mode-prohibited" },
        } as CanvasSkillTrustFacts,
      },
      {
        contribution: {
          ...offering,
          scope: { mode: "code", projectId: "p", threadRef: "t" },
        } as unknown as CanvasSkillContribution,
        facts: trusted,
      },
    ]) {
      expect(canvasSkillLooksFromAdmitted([candidate], options)).toEqual({
        offered: [],
        leftOut: [],
      });
      expect(canvasSkillTemplatesFromAdmitted([candidate], options)).toEqual({
        offered: [],
        leftOut: [],
      });
    }
  });

  it("leaves out only an entry it cannot read, and keeps the rest of the skill's offer", () => {
    const mixed: CanvasSkillContribution = {
      ...contribution,
      looks: [
        { ...look("typo", "Typo"), brand: { ...brand, "colour-primary": "#000000" } },
        look("harbour", "Harbour"),
        look("harbour", "Harbour again"),
      ],
      templates: [
        { ...template("future"), blocks: [{ blockId: "x", schemaVersion: 1, kind: "hologram" }] },
        { ...template("newer"), schemaVersion: CANVAS_SCHEMA_VERSION + 1 },
        template("brief"),
      ],
    };
    const looks = canvasSkillLooksFromAdmitted([{ contribution: mixed, facts: trusted }], options);
    expect(looks.offered.map((offer) => offer.accepted)).toEqual(["harbour"]);
    expect(looks.leftOut).toMatchObject([
      { index: 0, reason: "unreadable" },
      { index: 2, id: "harbour", reason: "duplicate" },
    ]);
    expect(looks.leftOut[0]?.detail).toEqual(expect.any(String));
    const templates = canvasSkillTemplatesFromAdmitted(
      [{ contribution: mixed, facts: trusted }],
      options,
    );
    expect(templates.offered.map((offer) => offer.accepted)).toEqual(["brief"]);
    expect(templates.leftOut).toMatchObject([
      { index: 0, reason: "unreadable" },
      { index: 1, reason: "unreadable" },
    ]);
  });

  it("offers each skill's item once, eight from a skill, and no more than every skill may offer", () => {
    const twice = canvasSkillLooksFromAdmitted(
      [
        { contribution: offering, facts: trusted },
        { contribution: offering, facts: trusted },
      ],
      options,
    );
    expect(twice.offered.map((offer) => offer.accepted)).toEqual(["harbour"]);
    const nine: CanvasSkillContribution = {
      ...contribution,
      looks: Array.from({ length: 9 }, (_, index) => look(`l${String(index)}`, "Look")),
    };
    const fromOne = canvasSkillLooksFromAdmitted([{ contribution: nine, facts: trusted }], options);
    expect(fromOne.offered).toHaveLength(8);
    expect(fromOne.leftOut).toEqual([{ qualifiedId, index: 8, id: "l8", reason: "over-limit" }]);
    const capped = canvasSkillLooksFromAdmitted([{ contribution: nine, facts: trusted }], {
      ...options,
      max: 2,
    });
    expect(capped.offered).toHaveLength(2);
    expect(capped.leftOut.every((entry) => entry.reason === "over-limit")).toBe(true);
    expect(capped.leftOut).toHaveLength(7);
  });
});

import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts";
import type { CanvasRefreshRequest, CanvasRefreshSkill } from "@octant/contracts/canvas-refresh";
import type { StandaloneSkillRecord } from "@octant/contracts/extensions";
import { canvasLookDesignSystem } from "@octant/domain";
import { createCanvasSkillContributionResolver } from "./canvasSkillContributionResolver";
import {
  CanvasSkillLeftOutReporter,
  canvasSkillItemId,
  canvasSkillTrustFactsFromRecord,
  createCanvasSkillContributionLookup,
  offeredCanvasDocumentRecipes,
  offeredCanvasSkillLooksAndTemplates,
  type CanvasSkillLeftOutReport,
} from "./canvasSkillContributionLoader";

const digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000";
const qualifiedId = `agents-skills-directory:project:review:${digest}`;

const ids = {
  source: "55555555-5555-4555-8555-555555555555",
  project: "66666666-6666-4666-8666-666666666666",
  thread: "77777777-7777-4777-8777-777777777777",
  provider: "88888888-8888-4888-8888-888888888888",
  actor: "99999999-9999-4999-8999-999999999999",
} as const;

const definition: CanvasDefinition = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Audit",
  provenance: {
    mode: "chat",
    hostId: "local",
    projectId: ids.project,
    threadId: ids.thread,
    actor: { kind: "local-user", actorId: ids.actor },
    providerInstanceId: ids.provider,
    modelId: "model",
    createdAt: "2026-08-03T10:00:00.000Z",
  },
  sourceManifest: [
    {
      sourceId: ids.source,
      kind: "artifact",
      hostId: "local",
      projectId: ids.project,
      opaqueRef: "artifact:one",
      displayName: "Artifact",
    },
  ],
  blocks: [
    {
      blockId: "heading",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 1,
      text: "Audit",
    },
  ],
});

// A raw, provider-published contribution document as it would be carried on the
// reconciled skill record before the server re-validates it.
const contributionDocument = {
  schemaVersion: 1,
  kind: "canvas-skill-contribution",
  qualifiedId,
  version: "1.0.0",
  digest,
  sourceKind: "agents-skills-directory",
  supportedSources: ["artifact"],
  layouts: [],
  presentationRules: [],
} as const;

const skill: CanvasRefreshSkill = {
  qualifiedId: qualifiedId as CanvasRefreshSkill["qualifiedId"],
  version: "1.0.0" as CanvasRefreshSkill["version"],
};

const request = { recipe: { skill } } as unknown as CanvasRefreshRequest;

function record(overrides: Partial<StandaloneSkillRecord> = {}): StandaloneSkillRecord {
  return {
    skill: {
      qualifiedId: qualifiedId as StandaloneSkillRecord["skill"]["qualifiedId"],
      name: "review" as StandaloneSkillRecord["skill"]["name"],
      sourceKind: "agents-skills-directory",
      digest: digest as StandaloneSkillRecord["skill"]["digest"],
      available: true,
    },
    source: { kind: "agents-skills-directory", sourceRef: "skills/review" },
    version: "1.0.0" as StandaloneSkillRecord["version"],
    displayName: "Review",
    provenance: { reviewed: true },
    contentBytes: 0,
    reviewed: true,
    desiredEnabled: true,
    effectiveState: { kind: "effective" },
    canvasContribution: contributionDocument,
    ...overrides,
  } as StandaloneSkillRecord;
}

describe("createCanvasSkillContributionLookup", () => {
  it("derives trust facts from the authoritative record, never the document", () => {
    expect(canvasSkillTrustFactsFromRecord(record())).toEqual({
      installed: true,
      trusted: true,
      desiredEnabled: true,
      effectiveState: { kind: "effective" },
    });
    expect(
      canvasSkillTrustFactsFromRecord(record({ reviewed: false, desiredEnabled: false })),
    ).toEqual({
      installed: true,
      trusted: false,
      desiredEnabled: false,
      effectiveState: { kind: "effective" },
    });
  });

  it("returns undefined when the skill is not reconciled/in scope", () => {
    const lookup = createCanvasSkillContributionLookup({
      findSkillRecord: () => undefined,
      readContributionDocument: (candidate) => candidate.canvasContribution,
    });
    expect(lookup(skill, request)).toBeUndefined();
  });

  it("returns undefined when a reconciled skill publishes no contribution document", () => {
    const lookup = createCanvasSkillContributionLookup({
      findSkillRecord: () => record({ canvasContribution: undefined }),
      readContributionDocument: (candidate) => candidate.canvasContribution,
    });
    expect(lookup(skill, request)).toBeUndefined();
  });

  it("treats a malformed published document as no contribution (fail closed)", () => {
    const lookup = createCanvasSkillContributionLookup({
      findSkillRecord: () => record({ canvasContribution: { kind: "not-a-contribution" } }),
      readContributionDocument: (candidate) => candidate.canvasContribution,
    });
    expect(lookup(skill, request)).toBeUndefined();
  });

  it("decodes a published document and pairs it with the record's trust facts", () => {
    const lookup = createCanvasSkillContributionLookup({
      findSkillRecord: () => record(),
      readContributionDocument: (candidate) => candidate.canvasContribution,
    });
    const source = lookup(skill, request);
    expect(source?.facts).toEqual({
      installed: true,
      trusted: true,
      desiredEnabled: true,
      effectiveState: { kind: "effective" },
    });
    expect(source?.contribution.qualifiedId).toBe(qualifiedId);
  });
});

describe("Canvas skill contribution production path (loader + resolver)", () => {
  function resolveWith(overrides: Partial<StandaloneSkillRecord> = {}) {
    const resolve = createCanvasSkillContributionResolver({
      lookup: createCanvasSkillContributionLookup({
        findSkillRecord: () => record(overrides),
        readContributionDocument: (candidate) => candidate.canvasContribution,
      }),
    });
    return resolve(skill, request, definition);
  }

  it("admits a trusted, enabled skill that publishes a supported contribution", () => {
    const resolution = resolveWith();
    expect(resolution?.kind).toBe("admitted");
  });

  it("denies an installed but untrusted skill so publishing never grants authority", () => {
    expect(resolveWith({ reviewed: false })).toMatchObject({
      kind: "denied",
      denialCode: "untrusted",
    });
  });

  it("denies a trusted but disabled skill", () => {
    expect(resolveWith({ desiredEnabled: false })).toMatchObject({
      kind: "denied",
      denialCode: "not-enabled",
    });
  });

  it("denies a skill blocked by effective activation", () => {
    expect(
      resolveWith({ effectiveState: { kind: "blocked", reason: "mode-prohibited" } }),
    ).toMatchObject({
      kind: "denied",
      denialCode: "not-effective",
    });
  });
});

const fieldNotes = {
  id: "field-notes",
  title: "Field notes",
  whenToUse: "When a trusted skill offers a note.",
  skeleton: [{ kind: "rich-text", role: "The note." }],
} as const;

function contributionWith(recipes: ReadonlyArray<unknown>) {
  return { ...contributionDocument, recipes };
}

describe("offeredCanvasDocumentRecipes", () => {
  it("offers an enabled skill's recipe beside the in-tree catalog", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({ canvasContribution: contributionWith([fieldNotes]) }),
    ]);
    const idsOffered = offered.map((recipe) => String(recipe.id));
    expect(idsOffered).toContain("implementation-plan");
    expect(idsOffered).toContain("field-notes");
    expect(offered.find((recipe) => String(recipe.id) === "implementation-plan")?.skeleton).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "plan" })]),
    );
  });

  it("does not offer document recipes from a skill that is not enabled", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        desiredEnabled: false,
        canvasContribution: contributionWith([fieldNotes]),
      }),
    ]);
    expect(offered.map((recipe) => String(recipe.id))).not.toContain("field-notes");
    expect(offered.map((recipe) => String(recipe.id))).toContain("audit-report");
  });

  it("does not offer document recipes from a skill that is not trusted", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        reviewed: false,
        canvasContribution: contributionWith([fieldNotes]),
      }),
    ]);
    expect(offered.map((recipe) => String(recipe.id))).not.toContain("field-notes");
  });

  it("does not let a skill replace an in-tree document recipe", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        canvasContribution: contributionWith([
          {
            id: "implementation-plan",
            title: "Replaced",
            whenToUse: "Should not win.",
            skeleton: [{ kind: "rich-text", role: "Replacement." }],
          },
        ]),
      }),
    ]);
    const plan = offered.find((recipe) => String(recipe.id) === "implementation-plan");
    expect(plan?.title).toBe("Implementation plan");
    expect(plan?.skeleton.some((block) => block.kind === "plan")).toBe(true);
  });

  it("treats a recipe that names an unknown block as no contribution", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        canvasContribution: contributionWith([
          {
            id: "wireframe",
            title: "Wireframe",
            whenToUse: "Should not decode.",
            skeleton: [{ kind: "sankey", role: "A screen." }],
          },
        ]),
      }),
    ]);
    expect(offered.map((recipe) => String(recipe.id))).not.toContain("wireframe");
    expect(offered.map((recipe) => String(recipe.id))).toContain("postmortem");
  });

  it("does not offer recipes from a skill scoped to a thread", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        canvasContribution: contributionWith([fieldNotes]),
        scope: {
          mode: "code",
          projectId: ids.project,
          threadRef: ids.thread,
        } as StandaloneSkillRecord["scope"],
      }),
    ]);
    expect(offered.map((recipe) => String(recipe.id))).not.toContain("field-notes");
  });

  it("does not offer recipes from a skill found at a Project root", () => {
    const offered = offeredCanvasDocumentRecipes([
      record({
        canvasContribution: contributionWith([fieldNotes]),
        projectScope: {
          mode: "code",
          projectId: ids.project,
        } as StandaloneSkillRecord["projectScope"],
      }),
    ]);
    expect(offered.map((recipe) => String(recipe.id))).not.toContain("field-notes");
  });
});

describe("offeredCanvasSkillLooksAndTemplates", () => {
  const studio = canvasLookDesignSystem("studio", "dark")!.brand;
  const harbour = {
    id: "harbour",
    name: "Harbour",
    brand: { ...studio, "color-primary": "#7dd3fc" } as typeof studio,
  };
  const brief = {
    id: "brief",
    title: "Launch brief",
    summary: "A one-page brief with a picture of the launch.",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blocks: [
      { blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" },
      {
        blockId: "photo",
        schemaVersion: 1,
        kind: "image",
        browserCaptureId: "abababab-abab-4bab-8bab-abababababab",
        alt: "The checkout page",
      },
    ],
    look: { name: harbour.name, brand: harbour.brand },
  };
  const offering = (extras: Record<string, unknown>) => ({ ...contributionDocument, ...extras });

  it("offers a trusted, enabled skill's looks and templates under the host's own ids", () => {
    const offers = offeredCanvasSkillLooksAndTemplates([
      record({ canvasContribution: offering({ looks: [harbour], templates: [brief] }) }),
    ]);
    expect(offers.looks).toHaveLength(1);
    const [look] = offers.looks;
    expect(look?.skill).toBe("Review");
    expect(look?.designSystem.name).toBe("Harbour");
    expect(String(look?.lookId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    // The same skill and item always name the same id, and a look and a
    // template with the same id in the skill never share one.
    expect(String(look?.lookId)).toBe(
      canvasSkillItemId({ qualifiedId } as never, "look", "harbour"),
    );
    expect(canvasSkillItemId({ qualifiedId } as never, "template", "harbour")).not.toBe(
      String(look?.lookId),
    );

    const [template] = offers.templates;
    expect(template?.summary).toMatchObject({
      skill: "Review",
      title: "Launch brief",
      summary: "A one-page brief with a picture of the launch.",
      blockCount: 2,
      lookName: "Harbour",
    });
    // What resolves only under a thread leaves as it does from a kept template.
    expect(template?.summary.omitted.map((omission) => omission.what)).toEqual(["browser-capture"]);
    expect(template?.template.blocks[1]?.kind).toBe("callout");
    expect(template?.template.designSystem?.name).toBe("Harbour");
  });

  it("offers nothing from a skill that is untrusted, turned off, not in effect, or scoped", () => {
    const document = offering({ looks: [harbour], templates: [brief] });
    for (const overrides of [
      { reviewed: false },
      { desiredEnabled: false },
      { effectiveState: { kind: "blocked", reason: "mode-prohibited" } },
      {
        scope: {
          mode: "code",
          projectId: ids.project,
          threadRef: ids.thread,
        },
      },
      { projectScope: { mode: "code", projectId: ids.project } },
    ] as ReadonlyArray<Partial<StandaloneSkillRecord>>) {
      expect(
        offeredCanvasSkillLooksAndTemplates([
          record({ ...overrides, canvasContribution: document }),
        ]),
      ).toMatchObject({ looks: [], templates: [] });
    }
  });

  it("offers nothing a skill publishes under another skill's identity", () => {
    const other = `agents-skills-directory:project:other:${digest}`;
    expect(
      offeredCanvasSkillLooksAndTemplates([
        record({ canvasContribution: offering({ qualifiedId: other, looks: [harbour] }) }),
      ]).looks,
    ).toEqual([]);
  });

  it("holds each look and template to the checks a kept one passes, and never replaces a preset", () => {
    const { ["color-danger"]: _danger, ...missing } = harbour.brand;
    const offers = offeredCanvasSkillLooksAndTemplates([
      record({
        canvasContribution: offering({
          looks: [
            harbour,
            { id: "faint", name: "Faint", brand: { ...harbour.brand, "color-text": "#2a2a2a" } },
            { id: "partial", name: "Partial", brand: missing },
            { id: "named", name: "quiet", brand: harbour.brand },
            { id: "quiet", name: "Not quiet", brand: harbour.brand },
          ],
          templates: [
            brief,
            { ...brief, id: "implementation-plan", title: "Plan of mine" },
            { ...brief, id: "own-plan", title: "Implementation plan" },
            {
              ...brief,
              id: "faint",
              title: "Faint brief",
              look: { name: "Faint", brand: { ...harbour.brand, "color-text": "#2a2a2a" } },
            },
          ],
        }),
      }),
    ]);
    expect(offers.looks.map((look) => look.designSystem.name)).toEqual(["Harbour"]);
    expect(offers.templates.map((template) => template.summary.title)).toEqual(["Launch brief"]);
  });

  it("leaves out only the entry it cannot take, and keeps the rest of the skill's contribution", () => {
    const nine = Array.from({ length: 9 }, (_, index) => ({
      ...harbour,
      id: `harbour-${String(index)}`,
      name: `Harbour ${String(index)}`,
    }));
    const cases = [
      {
        what: "a brand token it does not know",
        extras: {
          looks: [
            { ...harbour, id: "typo", brand: { ...harbour.brand, "colour-primary": "#000" } },
            harbour,
          ],
          templates: [brief],
        },
        looks: ["Harbour"],
        templates: ["Launch brief"],
        leftOut: { looks: [{ index: 0, reason: "unreadable" }], templates: [] },
      },
      {
        what: "a block kind it does not know",
        extras: {
          looks: [harbour],
          templates: [
            {
              ...brief,
              id: "future",
              blocks: [{ blockId: "x", schemaVersion: 1, kind: "hologram" }],
            },
            brief,
          ],
        },
        looks: ["Harbour"],
        templates: ["Launch brief"],
        leftOut: { looks: [], templates: [{ index: 0, reason: "unreadable" }] },
      },
      {
        what: "a schema version newer than this host's",
        extras: {
          looks: [harbour],
          templates: [{ ...brief, id: "newer", schemaVersion: CANVAS_SCHEMA_VERSION + 1 }, brief],
        },
        looks: ["Harbour"],
        templates: ["Launch brief"],
        leftOut: { looks: [], templates: [{ index: 0, reason: "unreadable" }] },
      },
      {
        what: "a ninth look",
        extras: { looks: nine, templates: [brief] },
        looks: nine.slice(0, 8).map((look) => look.name),
        templates: ["Launch brief"],
        leftOut: { looks: [{ index: 8, id: "harbour-8", reason: "over-limit" }], templates: [] },
      },
    ];
    for (const entry of cases) {
      const document = { ...offering(entry.extras), recipes: [fieldNotes] };
      const offers = offeredCanvasSkillLooksAndTemplates([
        record({ canvasContribution: document }),
      ]);
      expect(
        offers.looks.map((look) => look.designSystem.name),
        entry.what,
      ).toEqual(entry.looks);
      expect(
        offers.templates.map((template) => template.summary.title),
        entry.what,
      ).toEqual(entry.templates);
      expect(offers.leftOut, entry.what).toMatchObject(entry.leftOut);
      expect(offers.leftOut?.looks, entry.what).toHaveLength(entry.leftOut.looks.length);
      expect(offers.leftOut?.templates, entry.what).toHaveLength(entry.leftOut.templates.length);
      // The skill's recipes, and its contribution to a refresh, still stand.
      expect(
        offeredCanvasDocumentRecipes([record({ canvasContribution: document })]).map((recipe) =>
          String(recipe.id),
        ),
        entry.what,
      ).toContain("field-notes");
      expect(
        createCanvasSkillContributionLookup({
          findSkillRecord: () => record({ canvasContribution: document }),
          readContributionDocument: (found) => found.canvasContribution,
        })(skill, request),
        entry.what,
      ).toBeDefined();
    }
  });

  it("reports each entry it leaves out once, by skill and reason, never by what it holds", () => {
    const reports: CanvasSkillLeftOutReport[] = [];
    const reporter = new CanvasSkillLeftOutReporter((entry) => reports.push(entry));
    const typo = {
      ...harbour,
      id: "typo",
      brand: { ...harbour.brand, "colour-primary": "#0f0f0f" },
    };
    const skills = [
      record({
        canvasContribution: offering({
          looks: [typo, harbour, harbour],
          templates: [{ ...brief, id: "newer", schemaVersion: CANVAS_SCHEMA_VERSION + 1 }],
        }),
      }),
    ];
    const offers = offeredCanvasSkillLooksAndTemplates(skills);
    expect(reporter.offers(offers)).toBe(offers);
    // The offers are read again for each listing; nothing is reported twice.
    reporter.offers(offeredCanvasSkillLooksAndTemplates(skills));
    expect(reports).toEqual([
      { skill: qualifiedId, kind: "look", index: 0, reason: "unreadable" },
      { skill: qualifiedId, kind: "look", index: 2, id: "harbour", reason: "duplicate" },
      { skill: qualifiedId, kind: "template", index: 0, reason: "unreadable" },
    ]);
    expect(reporter.remembered).toBe(3);
    const logged = JSON.stringify(reports);
    expect(logged).not.toContain("colour-primary");
    expect(logged).not.toContain("#0f0f0f");
    expect(logged).not.toContain(brief.title);
  });

  it("remembers only what the latest offers leave out, however often a skill is edited", () => {
    const reports: CanvasSkillLeftOutReport[] = [];
    const reporter = new CanvasSkillLeftOutReporter((entry) => reports.push(entry));
    const typo = {
      ...harbour,
      id: "typo",
      brand: { ...harbour.brand, "colour-primary": "#0f0f0f" },
    };
    // Each edit of the skill is a new digest, so a new skill to report by.
    const editionId = (edition: number) =>
      `agents-skills-directory:project:review:sha256:${String(edition).repeat(64)}`;
    const listing = (edition: number) =>
      offeredCanvasSkillLooksAndTemplates([
        record({
          skill: {
            ...record().skill,
            qualifiedId: editionId(edition) as StandaloneSkillRecord["skill"]["qualifiedId"],
            digest:
              `sha256:${String(edition).repeat(64)}` as StandaloneSkillRecord["skill"]["digest"],
          },
          canvasContribution: offering({
            qualifiedId: editionId(edition),
            digest: `sha256:${String(edition).repeat(64)}`,
            looks: [typo, harbour],
          }),
        }),
      ]);
    const editions = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (const edition of editions) {
      expect(listing(edition).leftOut?.looks, String(edition)).toHaveLength(1);
      reporter.offers(listing(edition));
      reporter.offers(listing(edition));
      expect(reporter.remembered, String(edition)).toBe(1);
    }
    expect(reports.map((entry) => entry.skill)).toEqual(editions.map(editionId));
    // An entry that returns after it was gone is new again; a skill that
    // leaves nothing out leaves nothing remembered.
    reporter.offers(listing(1));
    expect(reports.at(-1)).toEqual({
      skill: editionId(1),
      kind: "look",
      index: 0,
      reason: "unreadable",
    });
    reporter.offers(
      offeredCanvasSkillLooksAndTemplates([
        record({ canvasContribution: offering({ looks: [harbour] }) }),
      ]),
    );
    expect(reporter.remembered).toBe(0);
    expect(reports).toHaveLength(editions.length + 1);
  });

  it("takes eight looks from one skill, and reads no more than thirty-two of its entries", () => {
    const listed = Array.from({ length: 40 }, (_, index) => ({
      ...harbour,
      id: `harbour-${String(index)}`,
      name: `Harbour ${String(index)}`,
    }));
    const offers = offeredCanvasSkillLooksAndTemplates([
      record({ canvasContribution: offering({ looks: listed }) }),
    ]);
    expect(offers.looks).toHaveLength(8);
    expect(offers.leftOut?.looks.at(-1)).toMatchObject({
      index: 32,
      reason: "over-limit",
      detail: "8 more were not read.",
    });
  });

  it("keeps a template's choice without its candidates, and drops one its schema cannot hold", () => {
    const { look: _look, ...plain } = brief;
    const offers = offeredCanvasSkillLooksAndTemplates([
      record({
        canvasContribution: offering({
          templates: [
            // A look names its scheme, which needs a newer schema than 34.
            { ...brief, id: "early", title: "Early brief", schemaVersion: 34 },
            {
              ...plain,
              schemaVersion: 34,
              blocks: [
                {
                  blockId: "pick",
                  schemaVersion: 1,
                  kind: "choice",
                  prompt: "Pick",
                  questions: [
                    {
                      id: "q",
                      prompt: "Which?",
                      selection: "single",
                      options: [{ id: "a", label: "A" }],
                    },
                  ],
                  candidates: [
                    { questionId: "q", optionId: "a", canvasId: ids.thread, keep: "look" },
                  ],
                },
              ],
            },
          ],
        }),
      }),
    ]);
    // Its candidates name a Canvas, which a template leaves behind, so what
    // it keeps is a plain choice the host admits.
    expect(offers.templates.map((template) => template.summary.title)).toEqual(["Launch brief"]);
    expect(offers.templates[0]?.summary.omitted.map((omission) => omission.what)).toEqual([
      "thread-link",
    ]);
  });
});

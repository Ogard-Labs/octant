import { createHash } from "node:crypto";
import { Schema } from "effect";
import {
  CANVAS_LOOK_IDS,
  CanvasLibraryLookId,
  CanvasLibraryTemplateId,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import {
  CANVAS_CONTRIBUTED_MAX_LOOKS,
  CANVAS_CONTRIBUTED_MAX_TEMPLATES,
  type CanvasContributedLook,
  type CanvasContributedTemplateSummary,
  type CanvasLibraryTemplate,
} from "@octant/contracts/canvas-library";
import type { CanvasRefreshRequest, CanvasRefreshSkill } from "@octant/contracts/canvas-refresh";
import type { StandaloneSkillRecord } from "@octant/contracts/extensions";
import {
  canvasContributedLook,
  canvasContributedTemplate,
  validateCanvasDefinition,
  type CanvasTemplateContents,
} from "@octant/domain";
import {
  CANVAS_SKILL_MAX_LOOKS,
  CANVAS_SKILL_MAX_TEMPLATES,
  decodeCanvasSkillContribution,
  type CanvasDocumentRecipe,
  type CanvasSkillContribution,
} from "@octant/plugin-api/canvas-skill";
import {
  canvasDocumentRecipesFromAdmitted,
  canvasSkillLooksFromAdmitted,
  canvasSkillTemplatesFromAdmitted,
  type AdmitCanvasSkillContributionInput,
  type CanvasSkillOfferLeftOut,
  type CanvasSkillOfferLeftOutReason,
  type CanvasSkillTrustFacts,
} from "@octant/plugin-host/canvas-skill-contributions";
import { inTreeCanvasDocumentRecipes } from "./canvasDocumentRecipes";
import type { CanvasSkillContributionSource } from "./canvasSkillContributionResolver";

/**
 * Read the raw, provider-published Canvas contribution document for a resolved
 * skill record, or undefined when the skill publishes none. This is the
 * production seam a skill package populates once it ships parsed Canvas
 * contribution content (carried on the reconciled skill record). It is
 * intentionally injectable so the wiring can evolve (skill metadata, manifest,
 * on-disk content) without changing the admission policy.
 */
export type CanvasSkillContributionDocumentReader = (
  record: StandaloneSkillRecord,
  skill: CanvasRefreshSkill,
  request: CanvasRefreshRequest,
) => unknown | undefined;

export interface CanvasSkillContributionLookupDependencies {
  /**
   * Resolve the authoritative reconciled skill record for a refresh skill in
   * the request scope, or undefined when no such skill is installed/in scope.
   */
  readonly findSkillRecord: (
    skill: CanvasRefreshSkill,
    request: CanvasRefreshRequest,
  ) => StandaloneSkillRecord | undefined;
  /** Read the skill's published Canvas contribution document, if any. */
  readonly readContributionDocument: CanvasSkillContributionDocumentReader;
}

/**
 * Derive effective trust/enablement facts from an authoritative skill record.
 * A record present in the reconciled snapshot is installed; trust follows the
 * review decision, enablement the desired flag, and effectiveness the resolved
 * activation state. Facts are always taken from the record, never from the
 * contribution document, so a document can never assert its own trust.
 */
export function canvasSkillTrustFactsFromRecord(
  record: StandaloneSkillRecord,
): CanvasSkillTrustFacts {
  return {
    installed: true,
    trusted: record.reviewed,
    desiredEnabled: record.desiredEnabled,
    effectiveState: record.effectiveState,
  };
}

/**
 * Compose an authoritative skill record and its published contribution document
 * into the resolver's lookup. Returns undefined when the skill is not
 * reconciled/in scope or publishes no contribution; a malformed document is
 * treated as no contribution (fail closed) so a broken skill never contributes
 * layouts. When a document is present it is decoded and paired with the
 * record's trust facts, so the pure admission policy admits trusted enabled
 * skills and denies untrusted or disabled ones on the real production path.
 */
export function createCanvasSkillContributionLookup(
  deps: CanvasSkillContributionLookupDependencies,
): (
  skill: CanvasRefreshSkill,
  request: CanvasRefreshRequest,
) => CanvasSkillContributionSource | undefined {
  return (skill, request) => {
    const record = deps.findSkillRecord(skill, request);
    if (record === undefined) return undefined;
    const document = deps.readContributionDocument(record, skill, request);
    if (document === undefined) return undefined;
    let contribution;
    try {
      contribution = decodeCanvasSkillContribution(document);
    } catch {
      // A published-but-malformed contribution contributes nothing rather than
      // failing the refresh; the C2 skill gate still governs the skill.
      return undefined;
    }
    return { contribution, facts: canvasSkillTrustFactsFromRecord(record) };
  };
}

/**
 * Document recipes describe may offer from reconciled skill records.
 *
 * In-tree recipes are always offered. A skill contributes its recipes only
 * after the same decode and admission the refresh path uses, so a skill that
 * is not enabled, not trusted, or not effective contributes none. A skill
 * scoped to a thread or a Project contributes none here: describe reads no
 * Project, and a scoped recipe must not leak into another thread's or
 * Project's catalogue. A malformed
 * document contributes nothing rather than a partial recipe.
 */
export function offeredCanvasDocumentRecipes(
  records: ReadonlyArray<StandaloneSkillRecord>,
): ReadonlyArray<CanvasDocumentRecipe> {
  const candidates: Array<{
    readonly contribution: CanvasSkillContribution;
    readonly facts: CanvasSkillTrustFacts;
  }> = [];
  for (const record of records) {
    if (record.scope !== undefined || record.projectScope !== undefined) continue;
    const document = record.canvasContribution;
    if (document === undefined) continue;
    let contribution;
    try {
      contribution = decodeCanvasSkillContribution(document);
    } catch {
      continue;
    }
    candidates.push({ contribution, facts: canvasSkillTrustFactsFromRecord(record) });
  }
  return canvasDocumentRecipesFromAdmitted(candidates, inTreeCanvasDocumentRecipes());
}

/** A template a skill offers: how the chooser lists it, and what a Canvas made from it holds. */
export interface CanvasSkillOfferedTemplate {
  readonly summary: CanvasContributedTemplateSummary;
  readonly template: Pick<CanvasLibraryTemplate, "blocks" | "presentation" | "designSystem">;
}

/** Every look and template the admitted skills offer the person. */
export interface CanvasSkillOffers {
  readonly looks: ReadonlyArray<CanvasContributedLook>;
  readonly templates: ReadonlyArray<CanvasSkillOfferedTemplate>;
  /** Each look and template a skill listed and the host left out, with why. */
  readonly leftOut?: {
    readonly looks: ReadonlyArray<CanvasSkillOfferLeftOut>;
    readonly templates: ReadonlyArray<CanvasSkillOfferLeftOut>;
  };
}

/** A look or template a skill listed and the host left out: who and why, never what it holds. */
export interface CanvasSkillLeftOutReport {
  /** The skill's qualified id. */
  readonly skill: string;
  readonly kind: "look" | "template";
  /** Where it sits in the skill's list, from zero. */
  readonly index: number;
  /** Its id, when the host could read one. */
  readonly id?: string;
  readonly reason: CanvasSkillOfferLeftOutReason;
}

/**
 * Hands each look or template the offers leave out to `report` once, by its
 * skill, kind, place in the skill's list, id, and reason. The offers are read
 * again for every listing, so without this one bad entry would be reported on
 * each. It remembers only what the latest offers left out, so an entry is
 * reported when it first appears and again if it returns after it was gone,
 * and the memory never outgrows one listing however often a skill changes.
 * What the entry holds, and what the host could not read in it, is never
 * reported: that is the skill's text.
 */
export class CanvasSkillLeftOutReporter {
  readonly #report: (entry: CanvasSkillLeftOutReport) => void;
  #reported: ReadonlySet<string> = new Set();

  constructor(report: (entry: CanvasSkillLeftOutReport) => void) {
    this.#report = report;
  }

  /** How many left-out entries it remembers: those the latest offers left out. */
  get remembered(): number {
    return this.#reported.size;
  }

  /** Reports what these offers leave out that the previous ones did not, and hands them back. */
  offers(offers: CanvasSkillOffers): CanvasSkillOffers {
    const current = new Set<string>();
    const kinds = [
      ["look", offers.leftOut?.looks ?? []],
      ["template", offers.leftOut?.templates ?? []],
    ] as const;
    for (const [kind, entries] of kinds) {
      for (const entry of entries) {
        const line: CanvasSkillLeftOutReport = {
          skill: String(entry.qualifiedId),
          kind,
          index: entry.index,
          ...(entry.id === undefined ? {} : { id: entry.id }),
          reason: entry.reason,
        };
        const key = JSON.stringify(line);
        if (current.has(key)) continue;
        current.add(key);
        if (!this.#reported.has(key)) this.#report(line);
      }
    }
    this.#reported = current;
    return offers;
  }
}

/**
 * Looks and templates the person may wear or start from, beside their own.
 *
 * Each comes only from a skill that is installed, trusted, enabled, and in
 * effect, through the same admission the recipes use, and only from a skill
 * scoped to neither a thread nor a Project: the person's library belongs to
 * the whole host. The contribution must name the skill it came with, so one
 * skill cannot speak for another. Each look passes the checks a kept look
 * passes and each template keeps what a saved template keeps, and is a Canvas
 * the host would admit, or it is left out. Neither may take one of Octant's
 * own looks or recipes. Each is read on its own, so one the host cannot read,
 * or one past the skill's eight or every skill's thirty-two, is left out with
 * its reason and the rest still stand. Nothing here is journaled: the offers are read again
 * from the skills each time, so a skill turned off takes its offers with it.
 */
export function offeredCanvasSkillLooksAndTemplates(
  records: ReadonlyArray<StandaloneSkillRecord>,
): CanvasSkillOffers {
  const candidates: AdmitCanvasSkillContributionInput[] = [];
  const skillNames = new Map<string, string>();
  for (const record of records) {
    if (record.scope !== undefined || record.projectScope !== undefined) continue;
    const document = record.canvasContribution;
    if (document === undefined) continue;
    let contribution;
    try {
      contribution = decodeCanvasSkillContribution(document);
    } catch {
      continue;
    }
    if (contribution.looks === undefined && contribution.templates === undefined) continue;
    const qualifiedId = String(record.skill.qualifiedId);
    if (!skillNames.has(qualifiedId)) skillNames.set(qualifiedId, record.displayName);
    candidates.push({
      contribution,
      facts: canvasSkillTrustFactsFromRecord(record),
      expected: { qualifiedId: record.skill.qualifiedId },
    });
  }
  if (candidates.length === 0) return { looks: [], templates: [] };
  const skillOf = (contribution: CanvasSkillContribution) =>
    skillNames.get(String(contribution.qualifiedId)) ?? String(contribution.qualifiedId);

  const offeredLooks = canvasSkillLooksFromAdmitted(candidates, {
    reservedIds: CANVAS_LOOK_IDS,
    perSkill: CANVAS_SKILL_MAX_LOOKS,
    max: CANVAS_CONTRIBUTED_MAX_LOOKS,
    accept: (look) => {
      const reading = canvasContributedLook({
        name: look.name,
        brand: look.brand,
        ...(look.fonts === undefined ? {} : { fonts: look.fonts }),
      });
      return reading.kind === "look" ? reading.designSystem : undefined;
    },
  });
  const looks = offeredLooks.offered.map(
    (offer): CanvasContributedLook => ({
      lookId: decodeLookId(canvasSkillItemId(offer.contribution, "look", String(offer.item.id))),
      skill: skillOf(offer.contribution),
      designSystem: offer.accepted,
    }),
  );

  const recipes = inTreeCanvasDocumentRecipes();
  const recipeTitles = new Set(recipes.map((recipe) => recipe.title.trim().toLowerCase()));
  const offeredTemplates = canvasSkillTemplatesFromAdmitted(candidates, {
    reservedIds: recipes.map((recipe) => String(recipe.id)),
    perSkill: CANVAS_SKILL_MAX_TEMPLATES,
    max: CANVAS_CONTRIBUTED_MAX_TEMPLATES,
    accept: (template) => {
      if (recipeTitles.has(template.title.trim().toLowerCase())) return undefined;
      const reading = canvasContributedTemplate({
        blocks: template.blocks,
        ...(template.presentation === undefined ? {} : { presentation: template.presentation }),
        ...(template.look === undefined
          ? {}
          : {
              look: {
                name: template.look.name,
                brand: template.look.brand,
                ...(template.look.fonts === undefined ? {} : { fonts: template.look.fonts }),
              },
            }),
      });
      if (reading.kind === "refused") return undefined;
      return admittedTemplateContents(template.schemaVersion, template.title, reading.contents);
    },
  });
  const templates = offeredTemplates.offered.map((offer): CanvasSkillOfferedTemplate => {
    const { contents } = offer.accepted;
    return {
      summary: {
        templateId: decodeTemplateId(
          canvasSkillItemId(offer.contribution, "template", String(offer.item.id)),
        ),
        skill: skillOf(offer.contribution),
        title: offer.item.title,
        ...(offer.item.summary === undefined ? {} : { summary: offer.item.summary }),
        blockCount: contents.blocks.length,
        ...(contents.designSystem === undefined ? {} : { lookName: contents.designSystem.name }),
        omitted: contents.omitted,
      },
      template: {
        blocks: contents.blocks,
        ...(contents.presentation === undefined ? {} : { presentation: contents.presentation }),
        ...(contents.designSystem === undefined ? {} : { designSystem: contents.designSystem }),
      },
    };
  });

  return {
    looks,
    templates,
    leftOut: { looks: offeredLooks.leftOut, templates: offeredTemplates.leftOut },
  };
}

// A template's provenance names no real thread or Project: the host checks
// only that its blocks, presentation, and look make a Canvas it would admit,
// at the schema version the skill wrote them in.
const CHECK_PROVENANCE = {
  mode: "chat",
  hostId: "local",
  projectId: "00000000-0000-4000-8000-000000000000",
  threadId: "00000000-0000-4000-8000-000000000000",
  actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000000" },
  providerInstanceId: "00000000-0000-4000-8000-000000000000",
  modelId: "octant-skill-template",
  createdAt: "2026-01-01T00:00:00.000Z",
} as const;

function admittedTemplateContents(
  schemaVersion: number,
  title: string,
  contents: CanvasTemplateContents,
): { readonly contents: CanvasTemplateContents } | undefined {
  try {
    validateCanvasDefinition({
      schemaVersion,
      title,
      provenance: CHECK_PROVENANCE,
      sourceManifest: [],
      blocks: contents.blocks,
      ...(contents.presentation === undefined ? {} : { presentation: contents.presentation }),
      ...(contents.designSystem === undefined
        ? {}
        : { designSystem: contents.designSystem satisfies CanvasDesignSystem }),
    });
  } catch {
    return undefined;
  }
  return { contents };
}

const decodeLookId = Schema.decodeUnknownSync(CanvasLibraryLookId);
const decodeTemplateId = Schema.decodeUnknownSync(CanvasLibraryTemplateId);

/**
 * The host's id for a look or template a skill offers: the same for the same
 * skill and item each time, so a Canvas that wears a skill's look keeps
 * naming it, and never one of the person's own, which the host draws at
 * random. It is a GUID, as the person's own looks and templates are.
 */
export function canvasSkillItemId(
  contribution: Pick<CanvasSkillContribution, "qualifiedId">,
  kind: "look" | "template",
  itemId: string,
): string {
  const hex = createHash("sha256")
    .update(
      `octant-canvas-skill\u0000${String(contribution.qualifiedId)}\u0000${kind}\u0000${itemId}`,
    )
    .digest("hex");
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

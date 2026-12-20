import {
  CANVAS_SKILL_MAX_LISTED_ENTRIES,
  decodeCanvasSkillLook,
  decodeCanvasSkillTemplate,
  type CanvasDocumentRecipe,
  type CanvasSkillContribution,
  type CanvasSkillContributionDenialCode,
  type CanvasSkillContributionResolution,
  type CanvasSkillLook,
  type CanvasSkillTemplate,
} from "@octant/contracts/canvas-skill";
import type {
  ExtensionContentDigest,
  ExtensionEffectiveState,
  ExtensionPackageVersion,
  SourceQualifiedSkillId,
} from "@octant/contracts/extensions";

/**
 * Trust and enablement facts for a candidate Canvas skill contribution. These
 * are the *effective* facts already resolved by the extension activation
 * pipeline (see `resolveExtensionActivation`); this policy only decides whether
 * the contribution may reach the Canvas renderer.
 */
export interface CanvasSkillTrustFacts {
  readonly installed: boolean;
  readonly trusted: boolean;
  readonly desiredEnabled: boolean;
  readonly effectiveState: ExtensionEffectiveState;
}

export interface AdmitCanvasSkillContributionInput {
  readonly contribution: CanvasSkillContribution;
  readonly facts: CanvasSkillTrustFacts;
  /**
   * Optional pinned identity the caller expects. Identity is checked before
   * trust so a mismatch never leaks whether a skill is trusted or enabled.
   */
  readonly expected?: {
    readonly qualifiedId?: SourceQualifiedSkillId;
    readonly version?: ExtensionPackageVersion;
    readonly digest?: ExtensionContentDigest;
  };
}

function deny(
  denialCode: CanvasSkillContributionDenialCode,
  message: string,
): CanvasSkillContributionResolution {
  return { kind: "denied", denialCode, message };
}

/**
 * Decide whether a trusted, enabled skill may contribute layouts and
 * presentation rules to the Canvas renderer. Only a skill that is installed,
 * trusted, enabled, and effective contributes. Installing, selecting, or
 * mentioning a skill never satisfies these gates on its own, so contribution
 * can never grant authority. Checks run in a fixed order and fail closed.
 */
export function admitCanvasSkillContribution(
  input: AdmitCanvasSkillContributionInput,
): CanvasSkillContributionResolution {
  const { contribution, facts, expected } = input;

  if (
    expected?.qualifiedId !== undefined &&
    String(expected.qualifiedId) !== String(contribution.qualifiedId)
  ) {
    return deny("identity-mismatch", "Skill identity does not match the expected contribution.");
  }
  if (expected?.digest !== undefined && String(expected.digest) !== String(contribution.digest)) {
    return deny("identity-mismatch", "Skill content digest does not match the expected identity.");
  }
  // A pinned version must match exactly. An unversioned contribution cannot
  // satisfy a version pin, so an absent contribution version is a mismatch
  // (never an implicit match) to keep package-version provenance honest.
  if (
    expected?.version !== undefined &&
    (contribution.version === undefined ||
      String(expected.version) !== String(contribution.version))
  ) {
    return deny("version-mismatch", "Skill package version does not match the expected version.");
  }

  // Installation and trust are preconditions: a skill that is merely installed
  // or selected but not trusted contributes nothing.
  if (!facts.installed || !facts.trusted) {
    return deny(
      "untrusted",
      "Skill is not trusted; installation or selection does not grant a contribution.",
    );
  }
  if (!facts.desiredEnabled) {
    return deny(
      "not-enabled",
      "Skill is not enabled and contributes no layouts, rules, or recipes.",
    );
  }
  if (facts.effectiveState.kind !== "effective") {
    return deny(
      "not-effective",
      `Skill is not effective in this scope (${facts.effectiveState.reason}).`,
    );
  }

  return { kind: "admitted", contribution };
}

/**
 * Reduce a set of candidate contributions to only those that are admitted.
 * Denied candidates are dropped; callers that need denial reasons should call
 * `admitCanvasSkillContribution` directly.
 */
export function filterCanvasSkillContributions(
  candidates: ReadonlyArray<AdmitCanvasSkillContributionInput>,
): ReadonlyArray<CanvasSkillContribution> {
  const admitted: CanvasSkillContribution[] = [];
  for (const candidate of candidates) {
    const resolution = admitCanvasSkillContribution(candidate);
    if (resolution.kind === "admitted") admitted.push(resolution.contribution);
  }
  return admitted;
}

/**
 * How many document recipes describe may hand an agent.
 *
 * The catalog is read into the agent's context. In-tree recipes are always
 * offered; contributed recipes fill only the remaining room, in candidate
 * order, so a skill cannot flood the catalogue.
 */
export const CANVAS_OFFERED_DOCUMENT_RECIPE_MAX = 32;

/**
 * Document recipes a set of skill contributions may offer.
 *
 * Only an admitted contribution contributes recipes. A disabled, untrusted,
 * or ineffective skill contributes none. A recipe whose id is already
 * offered is dropped, so a skill cannot replace a canonical recipe or an
 * earlier admitted one.
 */
export function canvasDocumentRecipesFromAdmitted(
  candidates: ReadonlyArray<AdmitCanvasSkillContributionInput>,
  builtin: ReadonlyArray<CanvasDocumentRecipe> = [],
): ReadonlyArray<CanvasDocumentRecipe> {
  const offered: CanvasDocumentRecipe[] = [...builtin];
  const seen = new Set(builtin.map((recipe) => String(recipe.id)));
  for (const candidate of candidates) {
    if (offered.length >= CANVAS_OFFERED_DOCUMENT_RECIPE_MAX) break;
    const resolution = admitCanvasSkillContribution(candidate);
    if (resolution.kind !== "admitted") continue;
    const recipes = resolution.contribution.recipes ?? [];
    for (const recipe of recipes) {
      if (offered.length >= CANVAS_OFFERED_DOCUMENT_RECIPE_MAX) break;
      const id = String(recipe.id);
      if (seen.has(id)) continue;
      seen.add(id);
      offered.push(recipe);
    }
  }
  return offered;
}

/** A look or a template one admitted skill offers, with the skill it came from. */
export interface CanvasSkillOffer<Item, Accepted> {
  readonly contribution: CanvasSkillContribution;
  readonly item: Item;
  /** What the caller's check made of the item: a checked look, or a kept template. */
  readonly accepted: Accepted;
}

/**
 * Why an admitted skill's look or template is left out: the host cannot read
 * it (a token, a block kind, or a schema version it does not know), the skill
 * listed the same id earlier, it takes one of Octant's own ids, it fails the
 * checks the person's own pass, or it is past the skill's own limit or every
 * skill's together.
 */
export type CanvasSkillOfferLeftOutReason =
  | "unreadable"
  | "duplicate"
  | "reserved"
  | "failed-checks"
  | "over-limit";

/** One look or template left out, so the rest of the skill's offer still stands. */
export interface CanvasSkillOfferLeftOut {
  readonly qualifiedId: SourceQualifiedSkillId;
  /** Where it sits in the skill's list, from zero. */
  readonly index: number;
  /** Its id, when the host could read one. */
  readonly id?: string;
  readonly reason: CanvasSkillOfferLeftOutReason;
  /** What the host could not read in it, in a line. */
  readonly detail?: string;
}

/** What the admitted skills offer of one kind, and what each left out and why. */
export interface CanvasSkillOffered<Item, Accepted> {
  readonly offered: ReadonlyArray<CanvasSkillOffer<Item, Accepted>>;
  readonly leftOut: ReadonlyArray<CanvasSkillOfferLeftOut>;
}

export interface CanvasSkillOfferOptions<Item, Accepted> {
  /**
   * The ids of Octant's own presets of this kind. A skill's item that takes
   * one is left out, so a skill can add to them but never replace one.
   */
  readonly reservedIds: ReadonlyArray<string>;
  /**
   * The checks an item must pass before it is offered: the same the person's
   * own looks and templates pass. Returns what is offered, or undefined to
   * leave the item out. `@octant/plugin-host` holds the gates; the caller
   * brings the checks, which live with the Canvas rules.
   */
  readonly accept: (item: Item) => Accepted | undefined;
  /** The most items one skill may offer. */
  readonly perSkill: number;
  /** The most items every skill together may offer. */
  readonly max: number;
}

/**
 * Looks the admitted skills offer. A skill that is untrusted, not enabled,
 * or not effective offers none, and one scoped to a thread or a Project
 * offers none either: the person's looks belong to the whole host, so a
 * scoped look would leak past its scope. Each look is read on its own and
 * passes `accept`, or it alone is left out with its reason; so is one with a
 * preset's id, and one past the limits.
 */
export function canvasSkillLooksFromAdmitted<Accepted>(
  candidates: ReadonlyArray<AdmitCanvasSkillContributionInput>,
  options: CanvasSkillOfferOptions<CanvasSkillLook, Accepted>,
): CanvasSkillOffered<CanvasSkillLook, Accepted> {
  return offersFromAdmitted(
    candidates,
    (contribution) => contribution.looks ?? [],
    decodeCanvasSkillLook,
    options,
  );
}

/**
 * Templates the admitted skills offer, under the same gates and rules as
 * looks. A template that does not pass `accept` (its look fails the checks,
 * or what it keeps is not a Canvas the host would admit) is left out.
 */
export function canvasSkillTemplatesFromAdmitted<Accepted>(
  candidates: ReadonlyArray<AdmitCanvasSkillContributionInput>,
  options: CanvasSkillOfferOptions<CanvasSkillTemplate, Accepted>,
): CanvasSkillOffered<CanvasSkillTemplate, Accepted> {
  return offersFromAdmitted(
    candidates,
    (contribution) => contribution.templates ?? [],
    decodeCanvasSkillTemplate,
    options,
  );
}

function offersFromAdmitted<Item extends { readonly id: string }, Accepted>(
  candidates: ReadonlyArray<AdmitCanvasSkillContributionInput>,
  entriesOf: (contribution: CanvasSkillContribution) => ReadonlyArray<unknown>,
  read: (entry: unknown) => Item,
  options: CanvasSkillOfferOptions<Item, Accepted>,
): CanvasSkillOffered<Item, Accepted> {
  const reserved = new Set(options.reservedIds);
  const offered: Array<CanvasSkillOffer<Item, Accepted>> = [];
  const leftOut: CanvasSkillOfferLeftOut[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.contribution.scope !== undefined) continue;
    const resolution = admitCanvasSkillContribution(candidate);
    if (resolution.kind !== "admitted") continue;
    const { contribution } = resolution;
    const { qualifiedId } = contribution;
    const entries = entriesOf(contribution);
    let fromThisSkill = 0;
    for (const [index, entry] of entries.slice(0, CANVAS_SKILL_MAX_LISTED_ENTRIES).entries()) {
      let item: Item;
      try {
        item = read(entry);
      } catch (error) {
        leftOut.push({ qualifiedId, index, reason: "unreadable", detail: firstLine(error) });
        continue;
      }
      const id = String(item.id);
      const leave = (reason: CanvasSkillOfferLeftOutReason) =>
        leftOut.push({ qualifiedId, index, id, reason });
      const key = `${String(qualifiedId)}\u0000${id}`;
      if (seen.has(key)) {
        leave("duplicate");
        continue;
      }
      seen.add(key);
      if (reserved.has(id)) {
        leave("reserved");
        continue;
      }
      if (fromThisSkill >= options.perSkill || offered.length >= options.max) {
        leave("over-limit");
        continue;
      }
      const accepted = options.accept(item);
      if (accepted === undefined) {
        leave("failed-checks");
        continue;
      }
      fromThisSkill += 1;
      offered.push({ contribution, item, accepted });
    }
    if (entries.length > CANVAS_SKILL_MAX_LISTED_ENTRIES) {
      leftOut.push({
        qualifiedId,
        index: CANVAS_SKILL_MAX_LISTED_ENTRIES,
        reason: "over-limit",
        detail: `${String(entries.length - CANVAS_SKILL_MAX_LISTED_ENTRIES)} more were not read.`,
      });
    }
  }
  return { offered, leftOut };
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split("\n").find((candidate) => candidate.trim().length > 0) ?? "Unreadable.";
  return line.trim().slice(0, 256);
}

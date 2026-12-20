/**
 * What a skill may offer the Canvas: layouts and presentation rules, document
 * recipes, and looks and templates the person can start from. A skill
 * declares it as data, never code; the host decodes it at its trust boundary
 * and offers it only while the skill is installed, trusted, enabled, and in
 * effect. A skill's looks and templates pass the same checks as the person's
 * own and never replace one of Octant's presets. The schemas live in
 * `@octant/contracts/canvas-skill`.
 *
 * `decodeCanvasSkillContribution` reads looks and templates only as a list,
 * because the host reads each entry on its own and leaves out only one it
 * cannot read. An author checks each entry with `decodeCanvasSkillLook` and
 * `decodeCanvasSkillTemplate`, which hold it to the schema the host reads it
 * with, so a misspelt token fails there rather than going missing.
 */
export {
  CANVAS_DOCUMENT_RECIPE_MAX,
  CANVAS_SKILL_MAX_LISTED_ENTRIES,
  CANVAS_SKILL_MAX_LOOKS,
  CANVAS_SKILL_MAX_TEMPLATES,
  CanvasDocumentRecipe,
  CanvasSkillContribution,
  CanvasSkillLook,
  CanvasSkillLookTokens,
  CanvasSkillTemplate,
  decodeCanvasSkillContribution,
  decodeCanvasSkillLook,
  decodeCanvasSkillTemplate,
} from "@octant/contracts/canvas-skill";

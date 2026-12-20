/**
 * What a skill may offer the Canvas: layouts and presentation rules, document
 * recipes, and looks and templates the person can start from. A skill
 * declares it as data, never code; the host decodes it at its trust boundary
 * and offers it only while the skill is installed, trusted, enabled, and in
 * effect. A skill's looks and templates pass the same checks as the person's
 * own and never replace one of Octant's presets. The schemas live in
 * `@octant/contracts/canvas-skill`.
 */
export {
  CANVAS_DOCUMENT_RECIPE_MAX,
  CANVAS_SKILL_MAX_LOOKS,
  CANVAS_SKILL_MAX_TEMPLATES,
  CanvasDocumentRecipe,
  CanvasSkillContribution,
  CanvasSkillLook,
  CanvasSkillLookTokens,
  CanvasSkillTemplate,
  decodeCanvasSkillContribution,
} from "@octant/contracts/canvas-skill";

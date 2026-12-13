import { Schema } from "effect";
import { MAX_PROJECT_HOOKS, ProjectHook, projectHookCombinationAllowed } from "./projectHooks";
import { MAX_PROJECT_ACTIONS, ProjectAction } from "./projects";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * The largest `.octant/project.json` the host reads. A file this size was not
 * written by hand, and a pushed commit can change it, so it is bounded before
 * it is parsed.
 */
export const MAX_PROJECT_REPOSITORY_CONFIG_BYTES = 65_536;

export const ProjectRepositoryAction = Schema.Struct({
  name: ProjectAction.fields.name,
  command: ProjectAction.fields.command,
  directory: ProjectAction.fields.directory,
});
export type ProjectRepositoryAction = typeof ProjectRepositoryAction.Type;

/** A hook as a repository writes it: the person's review gives it an id and turns it on. */
export const ProjectRepositoryHook = Schema.Struct({
  name: ProjectHook.fields.name,
  event: ProjectHook.fields.event,
  action: ProjectHook.fields.action,
  onFailure: ProjectHook.fields.onFailure,
}).check(Schema.makeFilter(projectHookCombinationAllowed));
export type ProjectRepositoryHook = typeof ProjectRepositoryHook.Type;

/**
 * What a repository suggests for a Project's actions, hooks and worktree setup.
 * Version 1 is strict: an unknown field refuses the whole file so a newer file
 * is never half-read by an older host.
 */
export const ProjectRepositoryConfigV1 = Schema.Struct({
  version: Schema.Literal(1),
  actions: Schema.Array(ProjectRepositoryAction).check(
    Schema.makeFilter(
      (actions) =>
        actions.length <= MAX_PROJECT_ACTIONS &&
        new Set(actions.map((action) => action.name.toLowerCase())).size === actions.length,
    ),
  ),
  hooks: Schema.optional(
    Schema.Array(ProjectRepositoryHook).check(Schema.isMaxLength(MAX_PROJECT_HOOKS)),
  ),
  /** The name of one of `actions` to offer as the worktree setup recipe. */
  setupAction: Schema.optional(ProjectAction.fields.name),
}).check(
  Schema.makeFilter(
    ({ actions, setupAction }) =>
      setupAction === undefined ||
      actions.some((action) => action.name.toLowerCase() === setupAction.toLowerCase()),
  ),
);
export type ProjectRepositoryConfigV1 = typeof ProjectRepositoryConfigV1.Type;
export const decodeProjectRepositoryConfigV1 = Schema.decodeUnknownSync(
  ProjectRepositoryConfigV1,
  STRICT_DECODE_OPTIONS,
);

export const ProjectRepositoryRefusalReason = Schema.Literals([
  "too-large",
  "unsupported-version",
  "invalid",
]);
export type ProjectRepositoryRefusalReason = typeof ProjectRepositoryRefusalReason.Type;

/**
 * The answer to "what does this repository suggest". `digest` identifies the
 * file's exact text so a later change can be offered as a difference. `hooks`
 * is present only for a window on this computer: a paired device never adopts
 * hooks, and a prompt hook can start a follow-up turn.
 */
export const ProjectRepositorySuggestion = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("found"),
    digest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    actions: ProjectRepositoryConfigV1.fields.actions,
    hooks: Schema.optional(
      Schema.Array(ProjectRepositoryHook).check(Schema.isMaxLength(MAX_PROJECT_HOOKS)),
    ),
    setupAction: Schema.optional(ProjectAction.fields.name),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: ProjectRepositoryRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  }),
]);
export type ProjectRepositorySuggestion = typeof ProjectRepositorySuggestion.Type;

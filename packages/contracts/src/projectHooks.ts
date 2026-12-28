import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { GuidString } from "./schemaPrimitives";

export const MAX_PROJECT_HOOKS = 10;
export const MAX_PROJECT_HOOK_OUTPUT_BYTES = 8192;
export const MAX_PROJECT_HOOK_FOLLOW_UPS = 2;

export const ProjectHookId = GuidString.pipe(Schema.brand("ProjectHookId"));
export type ProjectHookId = typeof ProjectHookId.Type;
export const decodeProjectHookId = Schema.decodeUnknownSync(ProjectHookId);

export const ProjectHookEvent = Schema.Literals(["after-turn", "before-commit", "manual"]);
/** Which event, action and failure choices a hook may combine; shared by saved hooks and a repository's suggestions. */
export const projectHookCombinationAllowed = ({
  action,
  event,
  onFailure,
}: {
  readonly action: { readonly kind: "command" | "prompt" };
  readonly event: typeof ProjectHookEvent.Type;
  readonly onFailure: "report" | "ask-agent-to-fix" | "block-commit";
}): boolean =>
  action.kind === "prompt"
    ? event === "after-turn" && onFailure === "report"
    : onFailure === "report" ||
      (event === "after-turn" && onFailure === "ask-agent-to-fix") ||
      (event === "before-commit" && onFailure === "block-commit");

export const ProjectHook = Schema.Struct({
  id: ProjectHookId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  event: ProjectHookEvent,
  enabled: Schema.Boolean,
  action: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("command"),
      command: Schema.Trimmed.check(
        Schema.isNonEmpty(),
        Schema.isMaxLength(500),
        Schema.makeFilter(
          (value) => !value.includes("\0") && !value.includes("\r") && !value.includes("\n"),
        ),
      ),
      timeoutSeconds: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 600 })),
    }),
    Schema.Struct({
      kind: Schema.Literal("prompt"),
      text: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2000)),
    }),
  ]),
  onFailure: Schema.Literals(["report", "ask-agent-to-fix", "block-commit"]),
}).check(Schema.makeFilter(projectHookCombinationAllowed));
export type ProjectHook = typeof ProjectHook.Type;

export const ProjectHooks = Schema.Array(ProjectHook).check(
  Schema.isMaxLength(MAX_PROJECT_HOOKS),
  Schema.makeFilter((hooks) => new Set(hooks.map(({ id }) => id)).size === hooks.length),
);
export type ProjectHooks = typeof ProjectHooks.Type;
export const decodeProjectHooks = Schema.decodeUnknownSync(ProjectHooks);

export const ProjectHookRun = Schema.Struct({
  hookId: ProjectHookId,
  name: Schema.String.check(Schema.isMaxLength(80)),
  event: ProjectHookEvent,
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
  threadId: GuidString,
  operationId: GuidString,
  status: Schema.Literals(["passed", "failed", "timed-out", "refused"]),
  exitCode: Schema.optional(Schema.Int),
  output: Schema.String.check(Schema.isMaxLength(MAX_PROJECT_HOOK_OUTPUT_BYTES)),
  followUp: Schema.optional(Schema.Literals(["started", "refused", "limit-reached"])),
  startedAt: UtcTimestamp,
  finishedAt: UtcTimestamp,
});
export type ProjectHookRun = typeof ProjectHookRun.Type;
export const decodeProjectHookRun = Schema.decodeUnknownSync(ProjectHookRun);
export const decodeProjectHookRuns = Schema.decodeUnknownSync(Schema.Array(ProjectHookRun));
export const PROJECT_HOOK_RUN_RECORDED = "project-hook.run-recorded@1";

export const ProjectHookManualRun = Schema.Struct({
  threadId: GuidString,
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
  hookId: ProjectHookId,
  operationId: GuidString,
});
export type ProjectHookManualRun = typeof ProjectHookManualRun.Type;
export const decodeProjectHookManualRun = Schema.decodeUnknownSync(ProjectHookManualRun);

export const PROJECT_HOOK_RESULTS_PATH = "/api/threads/project-hook-results";
export const RUN_PROJECT_HOOK_PATH = "/api/threads/project-hooks/run";

export const ProjectHookThread = Schema.Struct({
  threadId: GuidString,
  mode: Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]),
});
export type ProjectHookThread = typeof ProjectHookThread.Type;
export const decodeProjectHookThread = Schema.decodeUnknownSync(ProjectHookThread);

export const ProjectHookResults = Schema.Struct({
  runs: Schema.Array(ProjectHookRun),
  manualHooks: Schema.Array(Schema.Struct({ id: ProjectHookId, name: Schema.String })),
});
export type ProjectHookResults = typeof ProjectHookResults.Type;
export const decodeProjectHookResults = Schema.decodeUnknownSync(ProjectHookResults);

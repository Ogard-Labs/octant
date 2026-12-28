import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CodeCheckoutHead, CodeCheckoutId, CodeRepositoryId } from "./checkoutThreads";
import { BindingRevisionId, ProjectId } from "./projects";

const strict = { parseOptions: { onExcessProperty: "error" as const } } as const;

export const MAX_DISCOVERED_PROJECT_REPOSITORIES = 16;
export const MAX_DISCOVERED_WORKSPACE_FOLDERS = 32;
export const MAX_DISCOVERED_REPOSITORY_SUBMODULES = 64;

/**
 * A submodule declared in a repository's committed `.gitmodules`.
 * Submodules are listed for visibility; they do not get independent checkouts
 * or worktrees of their own.
 */
export const ProjectRepositorySubmodule = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  initialized: Schema.Boolean,
});
export type ProjectRepositorySubmodule = typeof ProjectRepositorySubmodule.Type;

/**
 * One Git repository discovered inside a checkout Project's granted folders (main
 * folder or an approved extra folder). Discovery is read-only and grants no
 * new filesystem authority.
 */
export const DiscoveredProjectRepository = Schema.Struct({
  repositoryId: CodeRepositoryId,
  checkoutId: CodeCheckoutId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  canonicalRoot: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
  source: Schema.Literals(["main-folder", "nested", "extra-folder"]),
  head: CodeCheckoutHead,
  submodules: Schema.optional(
    Schema.Array(ProjectRepositorySubmodule).check(
      Schema.isMaxLength(MAX_DISCOVERED_REPOSITORY_SUBMODULES),
    ),
  ),
});
export type DiscoveredProjectRepository = typeof DiscoveredProjectRepository.Type;

/**
 * A folder named by a `.code-workspace` file inside the Project's main folder.
 * A workspace file is data only: a folder sitting outside the Project's
 * granted folders is offered through the existing extra-folder picker receipt
 * flow and judged by `extraFolderRefusal`.
 */
export const DiscoveredWorkspaceFolder = Schema.Struct({
  workspaceFile: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
  status: Schema.Literals(["available", "already-included", "refused"]),
  reason: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
});
export type DiscoveredWorkspaceFolder = typeof DiscoveredWorkspaceFolder.Type;

export const ProjectRepositoriesList = Schema.Struct({
  kind: Schema.Literal("project-repositories"),
  projectId: ProjectId,
  bindingRevisionId: BindingRevisionId,
  repositories: Schema.Array(DiscoveredProjectRepository).check(
    Schema.isMaxLength(MAX_DISCOVERED_PROJECT_REPOSITORIES),
  ),
  truncated: Schema.Boolean,
  workspaceFolders: Schema.Array(DiscoveredWorkspaceFolder).check(
    Schema.isMaxLength(MAX_DISCOVERED_WORKSPACE_FOLDERS),
  ),
});
export type ProjectRepositoriesList = typeof ProjectRepositoriesList.Type;
export const decodeProjectRepositoriesList = Schema.decodeUnknownSync(
  ProjectRepositoriesList,
  STRICT_DECODE_OPTIONS,
);

/**
 * Live state and pointer diff of one submodule inside a parent checkout.
 * Commit and push inside submodules stay deferred; this lists status and
 * pointer changes and supports retrying initialization when it failed.
 */
export const CheckoutSubmoduleEntry = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  path: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  state: Schema.Literals(["uninitialized", "clean", "modified", "conflict"]),
  /** Commit recorded in the parent repository's index/HEAD. */
  expectedOid: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64))),
  /** Commit currently checked out in the submodule working tree, when initialized. */
  headOid: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64))),
  /** True when the initialized submodule has uncommitted changes of its own. */
  dirty: Schema.optional(Schema.Boolean),
});
export type CheckoutSubmoduleEntry = typeof CheckoutSubmoduleEntry.Type;

export const CheckoutSubmodulesView = Schema.Struct({
  kind: Schema.Literal("checkout-submodules"),
  checkoutId: CodeCheckoutId,
  submodules: Schema.Array(CheckoutSubmoduleEntry).check(
    Schema.isMaxLength(MAX_DISCOVERED_REPOSITORY_SUBMODULES),
  ),
  /** Non-empty when automatic submodule initialization failed and can be retried. */
  initFailure: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
});
export type CheckoutSubmodulesView = typeof CheckoutSubmodulesView.Type;
export const decodeCheckoutSubmodulesView = Schema.decodeUnknownSync(
  CheckoutSubmodulesView,
  STRICT_DECODE_OPTIONS,
);

export const RetryCheckoutSubmodulesResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("checkout-submodules-initialized"),
    view: CheckoutSubmodulesView,
  }),
  Schema.Struct({
    kind: Schema.Literal("checkout-submodules-failed"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
    view: Schema.optional(CheckoutSubmodulesView),
  }),
]);
export type RetryCheckoutSubmodulesResult = typeof RetryCheckoutSubmodulesResult.Type;
export const decodeRetryCheckoutSubmodulesResult = Schema.decodeUnknownSync(
  RetryCheckoutSubmodulesResult,
  STRICT_DECODE_OPTIONS,
);

import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import type { WindowWorkspace } from "@octant/contracts";
import { admissionSet } from "@octant/domain/shell-policy";
import { principalAnswererKind, type ClientPrincipal } from "./clientPrincipal";
import type { PrincipalRouteContext } from "./principalRouteContext";

/**
 * The usage a read is allowed to cover.
 *
 * Resolved from who asks and never derived from the request, because the
 * request is caller-supplied and cannot carry authority.
 *
 * - `host` covers every Project and everything filed in none. Only
 *   `resolveUsageProjectScope` states it, and only for the host's own person.
 * - `projects` narrows to subjects the durable thread projections place in one
 *   of the listed Projects. An empty list reads nothing rather than everything.
 * - `unfiled` narrows to subjects the host cannot place in any Project — an
 *   unfiled thread, or a subject type that carries no Project at all. It is the
 *   complement of `projects`, never a superset of it.
 */
export type UsageProjectScope =
  | { readonly kind: "host" }
  | { readonly kind: "unfiled" }
  | { readonly kind: "projects"; readonly projectIds: ReadonlyArray<string> };

/** Who asks for usage, as the route authenticated them. */
export type UsageReader = Pick<PrincipalRouteContext, "principal" | "scopeId">;

/**
 * Resolve the scope of an authenticated reader.
 *
 * The host's own person reads the whole ledger, at a window or on a device they
 * paired at Full access. Their Home and their Usage page count what they did,
 * and a window that counted only the Projects it has open gave a different
 * answer for every thread opened in it.
 *
 * Every other reader (a device held to a narrower level, one nothing proves the
 * person paired, an agent's grant) is held to the Projects of its own
 * workspace. `/api/usage/` is remote-forwarded and its detail names providers,
 * models, Projects, threads and token counts.
 */
export function resolveUsageProjectScope(
  principal: ClientPrincipal,
  readWorkspace: () => WindowWorkspace | undefined,
): UsageProjectScope {
  return principalAnswererKind(principal) === "host-person"
    ? { kind: "host" }
    : resolveWorkspaceUsageScope(readWorkspace());
}

/**
 * The scope of a reader held to its own workspace, from the workspace the host
 * persisted for it, never from anything it supplied.
 *
 * Usage surfaces are cross-mode, so the scope is every Project the workspace is
 * bound to right now: in Chat on one Project and Code on another, both are its
 * own.
 *
 * A workspace bound to no Project — the default one, and a reader that has not
 * persisted one — resolves to `unfiled`, not to the host ledger. "Bound to
 * nothing" is not authority over everything. Denying the read instead would
 * break the default workspace every reader starts in, and reading nothing would
 * hide its own unfiled usage, which is real and belongs to no one else.
 * `unfiled` is the honest answer: exactly the rows the host cannot attribute to
 * any Project.
 */
export function resolveWorkspaceUsageScope(
  workspace: WindowWorkspace | undefined,
): UsageProjectScope {
  if (workspace === undefined) return { kind: "unfiled" };
  const projectIds = [
    ...new Set(THREAD_ROUTES.flatMap((mode) => admissionSet(workspace, mode).map(String))),
  ];
  return projectIds.length === 0 ? { kind: "unfiled" } : { kind: "projects", projectIds };
}

/**
 * Whether a reader asked for a Project its scope does not hold.
 *
 * Such a request is refused rather than quietly filtered away, so a caller
 * learns it was denied instead of reading an empty result as if that Project
 * had no usage. An unnamed Project is scoped instead, which is what makes an
 * empty request honest.
 */
export function isOutsideUsageScope(
  scope: UsageProjectScope,
  projectId: string | undefined,
): boolean {
  if (projectId === undefined) return false;
  switch (scope.kind) {
    case "host":
      return false;
    case "unfiled":
      return true;
    case "projects":
      return !scope.projectIds.includes(projectId);
  }
}

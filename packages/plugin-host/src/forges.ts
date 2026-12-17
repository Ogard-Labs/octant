/**
 * Which forge adapters the host may offer.
 *
 * Installation, trust and enablement stay separate steps and each is a
 * precondition: an adapter missing any of them is withheld and never called.
 * The decision is made on every lookup, so disabling a plugin removes its
 * adapter before any network or credential use. Two adapters that name one
 * forge are both withheld rather than picking one, and a forge the host holds
 * itself (GitHub, over `gh`) is never taken by a plugin.
 */
import {
  FORGE_ADAPTER_CONTRIBUTION_KIND,
  FORGE_CAPABILITIES,
  type ForgeAdapter,
  type ForgeCapability,
  type ForgeViewerPermissions,
} from "@octant/plugin-api/forge";

type ForgeAdapterMethod = Exclude<
  keyof ForgeAdapter,
  "kind" | "forge" | "displayName" | "capabilities" | "hosts"
>;

/**
 * The methods each capability needs. `merge.queue` has none: the queue or
 * train is reported on reads and observations.
 */
export const FORGE_CAPABILITY_METHODS: Readonly<
  Record<ForgeCapability, ReadonlyArray<ForgeAdapterMethod>>
> = {
  "change-request.create": ["createChangeRequest"],
  "change-request.edit": ["updateChangeRequest"],
  "change-request.retarget": ["updateChangeRequest"],
  comment: ["comment"],
  "thread.resolve": ["resolveThread"],
  review: ["review"],
  "review.request-changes": ["review"],
  "review.line-comments": ["review"],
  "review.unapprove": ["unapprove"],
  reviewers: ["requestReviewers"],
  merge: ["merge"],
  "merge.auto": ["setAutoMerge"],
  "merge.queue": [],
  watch: ["observe"],
  "ci.logs": ["readCiLogs"],
  "ci.rerun": ["planCiRerun", "rerunCi"],
  "viewer-permissions": ["viewerPermissions"],
};

const ALWAYS_PRESENT: ReadonlyArray<ForgeAdapterMethod> = [
  "readRepository",
  "viewer",
  "listChangeRequests",
  "readChangeRequest",
];

const FORGE_KIND = /^[a-z][a-z0-9-]{1,31}$/;
const KNOWN_CAPABILITIES: ReadonlySet<string> = new Set(FORGE_CAPABILITIES);

export type ForgeAdapterDeclarationProblem =
  | "wrong-kind"
  | "bad-forge"
  | "bad-segments"
  | `missing-method:${ForgeAdapterMethod | ForgeCapability}`;

/**
 * The capabilities this host knows that the adapter declares. A value this
 * host does not know is ignored, so an adapter built against a newer
 * interface keeps the capabilities this host has.
 */
export function declaredForgeCapabilities(adapter: ForgeAdapter): ReadonlySet<ForgeCapability> {
  return new Set(
    adapter.capabilities.filter((value): value is ForgeCapability => KNOWN_CAPABILITIES.has(value)),
  );
}

/** Why the host refuses an adapter at registration; empty when it is well-formed. */
export function forgeAdapterDeclarationProblems(
  adapter: ForgeAdapter,
): ReadonlyArray<ForgeAdapterDeclarationProblem> {
  const problems: ForgeAdapterDeclarationProblem[] = [];
  if (adapter.kind !== FORGE_ADAPTER_CONTRIBUTION_KIND) problems.push("wrong-kind");
  if (!FORGE_KIND.test(String(adapter.forge))) problems.push("bad-forge");
  const { min, max } = adapter.hosts.segments;
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 2 || max > 22 || min > max) {
    problems.push("bad-segments");
  }
  for (const method of ALWAYS_PRESENT) {
    if (typeof adapter[method] !== "function") problems.push(`missing-method:${method}`);
  }
  for (const capability of declaredForgeCapabilities(adapter)) {
    const methods = FORGE_CAPABILITY_METHODS[capability];
    if (methods.some((method) => typeof adapter[method] !== "function")) {
      problems.push(`missing-method:${capability}`);
    }
  }
  return problems;
}

export interface ForgeAdapterActivationFacts {
  readonly installed: boolean;
  readonly trusted: boolean;
  readonly enabled: boolean;
}

export interface ForgeAdapterEntry {
  readonly pluginId: string;
  readonly adapter: ForgeAdapter;
  readonly facts: ForgeAdapterActivationFacts;
}

/**
 * The plugin adapters offered now, in forge order. `hostForges` are the
 * forges the host answers for itself; a plugin naming one is withheld.
 */
export function offeredForgeAdapters(
  entries: ReadonlyArray<ForgeAdapterEntry>,
  hostForges: ReadonlySet<string>,
): ReadonlyArray<ForgeAdapterEntry> {
  const claims = new Map<string, number>();
  for (const { adapter } of entries) {
    const forge = String(adapter.forge);
    claims.set(forge, (claims.get(forge) ?? 0) + 1);
  }
  return entries
    .filter(
      ({ adapter, facts }) =>
        facts.installed &&
        facts.trusted &&
        facts.enabled &&
        claims.get(String(adapter.forge)) === 1 &&
        !hostForges.has(String(adapter.forge)) &&
        forgeAdapterDeclarationProblems(adapter).length === 0,
    )
    .toSorted((left, right) =>
      String(left.adapter.forge).localeCompare(String(right.adapter.forge)),
    );
}

export type ForgeViewerAction = "merge" | "approve" | "push-to-head";

const ACTION_CAPABILITY: Readonly<Record<ForgeViewerAction, ForgeCapability | undefined>> = {
  merge: "merge",
  approve: "review",
  "push-to-head": undefined,
};

/**
 * Whether to show an action: the forge must support it (its capability is
 * declared), and the viewer must be allowed to take it. Without a permission
 * read the forge's own refusal stays the answer, as it is today.
 */
export function forgeActionVisibleToViewer(
  action: ForgeViewerAction,
  declared: ReadonlySet<ForgeCapability>,
  permissions: ForgeViewerPermissions | undefined,
): boolean {
  const capability = ACTION_CAPABILITY[action];
  if (capability !== undefined && !declared.has(capability)) return false;
  if (permissions === undefined) return true;
  if (action === "merge") return permissions.merge;
  if (action === "approve") return permissions.approve;
  return permissions.pushToHead;
}

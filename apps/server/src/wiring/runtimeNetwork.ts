import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { decodeThreadId, decodeProjectId } from "@octant/contracts";
import type { ExternalLinkedWorktreeStore } from "../checkout/externalLinkedWorktreeStore";
import { managedWorktreeHostScope } from "../checkout/managedWorktreeHostScope";
import type { ToolEgressRules } from "../harness/nativeHarnessEgressRules";
import {
  ProviderRuntimeNetwork,
  type ProviderRuntimeNetworkOptions,
  type RuntimeNetworkReviewer,
} from "../network/providerRuntimeNetwork";
import { SafeNetworkStore } from "../network/safeNetworkStore";
import type { PersistenceService } from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

/**
 * Safe networks and the provider runtime network. Both rebuild from the
 * journal here, before any provider launch is admitted. Runtimes run on the
 * proxy on macOS and Linux. A Linux capsule reaches its listener through a
 * Unix socket and its tool bridges through the forwarder's loopback relay;
 * OpenCode stays on open network there, because the host connects into its
 * server and the capsule's private network would cut that
 * (docs/design/network-egress.md § Provider runtime network).
 */
export function wireRuntimeNetwork(input: {
  readonly persistence: Pick<
    PersistenceService,
    | "journal"
    | "readProject"
    | "readProjects"
    | "readThreadWithCheckout"
    | "readThreadsWithCheckout"
    | "dataDirectory"
  >;
  readonly externalLinkedWorktrees?: Pick<ExternalLinkedWorktreeStore, "loadSync">;
  readonly toolEgressRules: Pick<ToolEgressRules, "projectRules" | "joinRecheck">;
  /** Octant Shield, for an unlisted host a runtime at Auto asks for. */
  readonly reviewer?: RuntimeNetworkReviewer;
  /** Whether a launch's thread is marked, which suspends its places. */
  readonly threadTainted?: ProviderRuntimeNetworkOptions["threadTainted"];
  readonly platform?: NodeJS.Platform;
}) {
  const { persistence, toolEgressRules } = input;
  const projectExists = (projectId: string): boolean => {
    try {
      return persistence.readProject(decodeProjectId(projectId)) !== undefined;
    } catch {
      return false;
    }
  };
  const safeNetworkStore = new SafeNetworkStore({
    journal: persistence.journal,
    projectExists,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  safeNetworkStore.load();
  const platform = input.platform ?? process.platform;
  let socketDirectory: string | undefined;
  if (platform === "linux") {
    socketDirectory = join(persistence.dataDirectory, "runtime-network");
    try {
      mkdirSync(socketDirectory, { recursive: true, mode: 0o700 });
    } catch {
      // A folder that cannot be made fails each launch's listener, which
      // refuses the runtime rather than opening its network.
    }
  }
  const providerRuntimeNetwork = new ProviderRuntimeNetwork({
    journal: persistence.journal,
    safeNetworks: safeNetworkStore,
    projectRules: (projectId) => toolEgressRules.projectRules(projectId),
    joinRecheck: (proxy) => toolEgressRules.joinRecheck(proxy),
    resolveProject: (root) =>
      resolveRuntimeProject(persistence, root, input.externalLinkedWorktrees),
    ...(input.reviewer === undefined ? {} : { reviewer: input.reviewer }),
    ...(input.threadTainted === undefined ? {} : { threadTainted: input.threadTainted }),
    enforced: platform === "darwin" || platform === "linux",
    ...(socketDirectory === undefined
      ? {}
      : { socketDirectory, openRuntimes: new Set(["opencode"] as const) }),
    hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  providerRuntimeNetwork.load();
  return { safeNetworkStore, providerRuntimeNetwork, projectExists };
}

/**
 * The Project whose rules and places a runtime's folder gets: a managed
 * worktree's own thread's Project, else the active folder or checkout Project whose
 * bound folder holds it. A folder no Project holds (a Chat scratch folder, a
 * probe's home) gets the account default and no Project rules.
 */
export function resolveRuntimeProject(
  persistence: Pick<PersistenceService, "readProjects" | "readThreadWithCheckout"> & {
    readonly readThreadsWithCheckout?: PersistenceService["readThreadsWithCheckout"];
  },
  root: string,
  externalLinkedWorktrees?: Pick<ExternalLinkedWorktreeStore, "loadSync">,
): string | undefined {
  let folder = root;
  try {
    folder = realpathSync(root);
  } catch {
    // A folder that does not resolve is compared as written.
  }
  // Managed worktrees sit in this host's folder beside the repository they
  // come from, or in the one Nightly's own host used before it had its own.
  const container = basename(dirname(dirname(folder)));
  if (managedWorktreeHostScope().recognized.some((names) => names.folderName === container)) {
    try {
      const thread = persistence.readThreadWithCheckout(decodeThreadId(basename(folder)));
      if (thread !== undefined) return String(thread.projectId);
    } catch {
      // Not a thread id: fall through to the bound folders.
    }
  }
  let best: { readonly id: string; readonly length: number } | undefined;
  const activeCheckoutProjects = new Map<
    string,
    { readonly canonicalRoot: string; readonly bindingRevisionId: string }
  >();
  for (const project of persistence.readProjects()) {
    if (project.type === THREAD_ROUTE.text || project.lifecycle !== "active") continue;
    const bound = project.binding.canonicalRoot;
    if (project.type === THREAD_ROUTE.checkout) {
      const revision = project.bindingHistory?.at(-1)?.revisionId;
      if (revision !== undefined) {
        activeCheckoutProjects.set(String(project.id), {
          canonicalRoot: bound,
          bindingRevisionId: String(revision),
        });
      }
    }
    if (folder !== bound && !folder.startsWith(bound.endsWith(sep) ? bound : `${bound}${sep}`)) {
      continue;
    }
    // The innermost bound folder wins when one Project's folder holds another's.
    if (best === undefined || bound.length > best.length) {
      best = { id: String(project.id), length: bound.length };
    }
  }
  if (externalLinkedWorktrees !== undefined && persistence.readThreadsWithCheckout !== undefined) {
    for (const thread of persistence.readThreadsWithCheckout()) {
      if (thread.lifecycle === "archived") continue;
      const project = activeCheckoutProjects.get(String(thread.projectId));
      if (project === undefined || String(thread.bindingRevisionId) !== project.bindingRevisionId) {
        continue;
      }
      const binding = externalLinkedWorktrees.loadSync(thread.checkoutId);
      if (
        binding === undefined ||
        String(binding.projectId) !== String(thread.projectId) ||
        String(binding.bindingRevisionId) !== project.bindingRevisionId ||
        String(binding.repositoryId) !== String(thread.repositoryId) ||
        binding.canonicalRepositoryPath !== project.canonicalRoot
      ) {
        continue;
      }
      const bound = binding.canonicalWorktreePath;
      if (folder !== bound && !folder.startsWith(bound.endsWith(sep) ? bound : `${bound}${sep}`)) {
        continue;
      }
      if (best === undefined || bound.length > best.length) {
        best = { id: String(thread.projectId), length: bound.length };
      }
    }
  }
  return best?.id;
}

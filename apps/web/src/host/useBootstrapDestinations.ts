import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createRemoteProductFetch,
  readRemoteSessionStanding,
  type RemoteSessionBridge,
  type RemoteSessionFacts,
} from "@octant/client-runtime";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { createProjectClient, type ProjectClient } from "@octant/client-runtime/project-client";
import {
  createRepositoryBootstrapClient,
  type RepositoryBootstrapClient,
} from "@octant/client-runtime/repository-bootstrap-client";
import type { HostId } from "@octant/contracts/host";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pairedComputerNavigation } from "./pairedComputerNavigation";

export interface BootstrapDestinationTarget {
  readonly hostId: HostId;
  readonly displayName: string;
  readonly connected: boolean;
  readonly actsAsHostPerson: boolean;
  readonly sessionCurrent: () => boolean;
  readonly bootstrapClient: RepositoryBootstrapClient;
  readonly projectClient: ProjectClient;
  /** Lowercased names and connected `owner/repo` keys already bound on that computer. */
  readonly boundRepositoryKeys: ReadonlySet<string>;
}

type CheckoutProjectSummary = Extract<
  ProjectSummary,
  { readonly type: typeof THREAD_ROUTE.checkout }
>;

const sessionTokens = new WeakMap<RemoteSessionFacts, number>();
let nextSessionToken = 1;

function sessionIdentity(session: RemoteSessionFacts | undefined): number {
  if (session === undefined) return 0;
  let token = sessionTokens.get(session);
  if (token === undefined) {
    token = nextSessionToken;
    nextSessionToken += 1;
    sessionTokens.set(session, token);
  }
  return token;
}

function readyRemoteSignature(
  transports: HostFederationTransports,
  pinnedHostId: HostId | undefined,
  open: boolean,
): string {
  const parts: string[] = [];
  for (const slot of transports.list()) {
    if (pinnedHostId !== undefined && slot.hostId !== pinnedHostId) continue;
    if (slot.kind !== "remote" || slot.bridge === undefined || slot.state.kind !== "ready") {
      continue;
    }
    if (!open) return "ready";
    parts.push(
      `${String(slot.hostId)}:${slot.displayName}:${String(sessionIdentity(slot.bridge.connection()?.session()))}`,
    );
  }
  return parts.sort().join("|");
}

/** Canonical matching keys for comparing whether a checkout Project is already bound on a destination computer. */
export function codeProjectRepositoryKeys(
  project: Pick<CheckoutProjectSummary, "name" | "connectedRepository">,
): ReadonlyArray<string> {
  const keys: string[] = [];
  if (project.connectedRepository !== undefined) {
    keys.push(
      `gh:${project.connectedRepository.owner.toLowerCase()}/${project.connectedRepository.repository.toLowerCase()}`,
    );
  }
  const normalizedName = project.name.trim().toLowerCase();
  if (normalizedName !== "") keys.push(`name:${normalizedName}`);
  return keys;
}

/** True when the destination computer does not already have this local checkout Project bound. */
export function destinationNeedsProject(
  destination: BootstrapDestinationTarget,
  project: Pick<CheckoutProjectSummary, "name" | "connectedRepository">,
): boolean {
  const keys = codeProjectRepositoryKeys(project);
  if (keys.length === 0) return true;
  if (project.connectedRepository !== undefined) {
    const ghKey = `gh:${project.connectedRepository.owner.toLowerCase()}/${project.connectedRepository.repository.toLowerCase()}`;
    return !destination.boundRepositoryKeys.has(ghKey);
  }
  return !keys.some((key) => destination.boundRepositoryKeys.has(key));
}

export function createBootstrapTargetForBridge(input: {
  readonly hostId: HostId;
  readonly displayName: string;
  readonly bridge: RemoteSessionBridge;
  readonly connected: boolean;
  readonly actsAsHostPerson: boolean;
  readonly boundRepositoryKeys?: ReadonlySet<string>;
  readonly slotCurrent?: () => boolean;
}): BootstrapDestinationTarget {
  const { bridge } = input;
  const session = bridge.connection()?.session();
  const sessionCurrent = () =>
    session !== undefined &&
    bridge.connection()?.session() === session &&
    input.slotCurrent?.() !== false;
  // Navigation can follow a renewed session. A reviewed clone, binding and
  // file transfer must all use the session whose access the person saw.
  const port = {
    ...pairedComputerNavigation(bridge).port,
    fetch: createRemoteProductFetch({ bridge, sessionCurrent }),
  };
  return {
    hostId: input.hostId,
    displayName: input.displayName,
    connected: input.connected,
    actsAsHostPerson: input.actsAsHostPerson,
    sessionCurrent,
    bootstrapClient: createRepositoryBootstrapClient(port),
    projectClient: createProjectClient(port),
    boundRepositoryKeys: input.boundRepositoryKeys ?? new Set(),
  };
}

/**
 * A ready transport lets the person open the dialog. Only an open dialog
 * asks the destination for permission and lists Projects for ranking.
 */
export function useBootstrapDestinations(
  transports: HostFederationTransports,
  {
    open,
    pinnedHostId,
    rankByProject,
  }: {
    readonly open: boolean;
    readonly pinnedHostId: HostId | undefined;
    readonly rankByProject: boolean;
  },
) {
  const readySignature = useSyncExternalStore(transports.subscribe, () =>
    readyRemoteSignature(transports, pinnedHostId, open),
  );
  const slots = useMemo(() => {
    if (!open || readySignature === "") return [];
    return transports
      .list()
      .filter(
        (slot): slot is typeof slot & { readonly bridge: RemoteSessionBridge } =>
          (pinnedHostId === undefined || slot.hostId === pinnedHostId) &&
          slot.kind === "remote" &&
          slot.bridge !== undefined &&
          slot.state.kind === "ready",
      );
  }, [open, readySignature, transports, pinnedHostId]);

  const [answer, setAnswer] = useState<{
    readonly slots: typeof slots;
    readonly targets: ReadonlyArray<BootstrapDestinationTarget>;
  }>();
  useEffect(() => {
    if (slots.length === 0) {
      setAnswer(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    async function discover() {
      const checked = await Promise.all(
        slots.map(async (slot) => {
          const connection = slot.bridge.connection();
          if (connection === undefined) return undefined;
          const reader = pairedComputerNavigation(slot.bridge);
          const standing = await readRemoteSessionStanding({
            authenticatedFetch: (input) => connection.authenticatedFetch({ ...input, signal }),
          });
          if (!standing.actsAsHostPerson || standing.accessLevel === "read-only") return undefined;
          return { slot, reader };
        }),
      );
      if (signal.aborted) return;
      const eligible = checked
        .filter((item) => item !== undefined)
        .filter(({ slot, reader }) => reader.isCurrent(transports.get(slot.hostId)));
      // Existing bindings only affect the order of multiple destinations
      // for a fixed local Project. Never ask another host for a pinned move.
      const targets = await Promise.all(
        eligible.map(async ({ slot, reader }) => {
          const boundRepositoryKeys = new Set<string>();
          if (rankByProject && eligible.length > 1) {
            const projects = await reader.listProjects().catch(() => undefined);
            for (const project of projects?.active ?? []) {
              if (project.type !== THREAD_ROUTE.checkout) continue;
              for (const key of codeProjectRepositoryKeys(project)) boundRepositoryKeys.add(key);
            }
          }
          if (signal.aborted || !reader.isCurrent(transports.get(slot.hostId))) return undefined;
          return createBootstrapTargetForBridge({
            hostId: slot.hostId,
            displayName: slot.displayName,
            bridge: slot.bridge,
            connected: true,
            actsAsHostPerson: true,
            boundRepositoryKeys,
            slotCurrent: () => reader.isCurrent(transports.get(slot.hostId)),
          });
        }),
      );
      if (!signal.aborted)
        setAnswer({ slots, targets: targets.filter((item) => item !== undefined) });
    }
    void discover();
    return () => controller.abort();
  }, [slots, transports, rankByProject]);

  // A new session never borrows a previous session's permission to clone.
  const targets = answer?.slots === slots ? answer.targets : undefined;
  return {
    canOpen: readySignature !== "",
    loading: slots.length > 0 && targets === undefined,
    destinations: targets ?? [],
  };
}

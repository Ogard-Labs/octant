import { THREAD_REMOTE_ACTION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  readRemoteSessionStanding,
  type HostResourceClient,
  type RemoteConnection,
} from "@octant/client-runtime";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { ProjectSummary } from "@octant/contracts/projects";
import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import type { RemoteTodoProject } from "../todos/useRemoteTodoProjects";
import { readComputerResources } from "./computerResources";
import type { HostFederationStack } from "./useHostFederationLifecycle";
import {
  chooseProjectPlacement,
  learnAvailability,
  PLACEMENT_INTERVAL_MS,
  PLACEMENT_KEY,
  readPlacementPreferences,
  type PlacementPreferences,
  type PlacementTarget,
} from "./threadPlacement";

type CheckoutProject = Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>;
interface Reading {
  readonly snapshot?: HostResourceSnapshot | undefined;
  readonly connection?: RemoteConnection | undefined;
  readonly observed: number;
}
const localId = String(LOCAL_HOST_ID);
const availabilityKey = "octant.create.availability.v1";

function availability(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(availabilityKey) ?? "{}");
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      Object.values(raw).every((value) => typeof value === "number" && value >= 0 && value <= 1)
    )
      return Object.fromEntries(Object.entries(raw));
  } catch {
    // Only local observations. A damaged history starts neutral.
  }
  return {};
}

function isCode(project: ProjectSummary): project is CheckoutProject {
  return project.type === THREAD_ROUTE.checkout && project.lifecycle === "active";
}

export function canLinkProjects(local: CheckoutProject, remote: CheckoutProject) {
  const here = local.connectedRepository;
  const there = remote.connectedRepository;
  return (
    !here ||
    !there ||
    (here.host.toLowerCase() === there.host.toLowerCase() &&
      here.owner.toLowerCase() === there.owner.toLowerCase() &&
      here.repository.toLowerCase() === there.repository.toLowerCase())
  );
}

export function usePlacementPreferences() {
  const [preferences, setPreferences] = useState(() => readPlacementPreferences());
  const restored = useRef(preferences);
  const [choosingLinks, setChoosingLinks] = useState(false);
  const linkedHosts = useMemo(
    () => new Set(preferences.links.map((link) => link.hostId)),
    [preferences.links],
  );
  const [error, setError] = useState<string>();
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === PLACEMENT_KEY || event.key === null)
        setPreferences(readPlacementPreferences());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function save(next: PlacementPreferences) {
    try {
      localStorage.setItem(PLACEMENT_KEY, JSON.stringify(next));
      setError(undefined);
      setPreferences(next);
    } catch {
      setError("Could not save load balancing preferences on this device.");
    }
  }
  return {
    preferences,
    restored,
    error,
    save,
    setChoosingLinks,
    projectHosts: choosingLinks ? undefined : linkedHosts,
  };
}

export function useThreadPlacement(
  federation: HostFederationStack | undefined,
  resources: HostResourceClient,
  localProjects: ReadonlyArray<ProjectSummary>,
  remoteProjects: ReadonlyArray<RemoteTodoProject>,
  {
    preferences,
    restored,
    error,
    save,
    setChoosingLinks,
  }: ReturnType<typeof usePlacementPreferences>,
) {
  const [availabilityByHost, setAvailabilityByHost] = useState(availability);
  const history = useRef(availabilityByHost);
  const nextObservation = useRef(0);
  const readings = useRef(new Map<string, Reading>());

  useEffect(() => {
    if (!federation || !preferences.enabled || preferences.links.length === 0) return;
    const { lifecycle, transports } = federation;
    const controller = new AbortController();
    const ids = new Set([localId, ...preferences.links.map((link) => link.hostId)]);
    const load = readings.current;
    const sample = (observe = true) => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const now = Date.now();
      const learn = observe && now >= nextObservation.current;
      if (learn) nextObservation.current = now + PLACEMENT_INTERVAL_MS;
      const changes: Record<string, number> = {};
      for (const host of lifecycle.list()) {
        const id = String(host.hostId);
        if (!ids.has(id) || host.through === "hub") continue;
        const ready = host.state === "ready";
        if (learn && (ready || host.state === "stale" || host.state === "unavailable")) {
          const value = learnAvailability(history.current[id] ?? 1, ready);
          if (value !== history.current[id]) changes[id] = value;
        }
        if (!ready) {
          load.delete(id);
          continue;
        }
        const connection = transports.get(id)?.bridge?.connection();
        void (async () => {
          if (id !== localId) {
            if (!connection) return;
            const standing = await readRemoteSessionStanding({
              authenticatedFetch: (input) => connection.authenticatedFetch({ ...input, signal }),
            });
            if (signal.aborted) return;
            if (!standing.actsAsHostPerson || standing.accessLevel !== "full") {
              load.delete(id);
              return;
            }
          }
          const result = await readComputerResources(resources, transports, localId, id, signal);
          if (!signal.aborted)
            load.set(id, {
              observed: Date.now(),
              connection,
              snapshot: result.status === "ready" ? result.snapshot : undefined,
            });
        })().catch(() => {
          if (!signal.aborted) load.delete(id);
        });
      }
      if (Object.keys(changes).length === 0) return;
      history.current = { ...history.current, ...changes };
      setAvailabilityByHost(history.current);
      try {
        localStorage.setItem(availabilityKey, JSON.stringify(history.current));
      } catch {
        // Keep the current window's observations if storage is unavailable.
      }
    };
    // Cold starts wait for the normal visible tick. Editing a link can request
    // fresh load immediately, but is not another observation of uptime.
    if (preferences !== restored.current && documentIsVisible()) sample(false);
    const stop = scheduleVisibleInterval(sample, PLACEMENT_INTERVAL_MS);
    return () => {
      controller.abort();
      stop();
      load.clear();
    };
  }, [federation, resources, preferences]);

  const computers = federation?.lifecycle.list().filter((host) => host.through !== "hub") ?? [];
  const projects = localProjects.filter(isCode);
  function choose(project: CheckoutProject, manual?: string, availableHere = true) {
    if (!preferences.enabled || !federation) return undefined;
    const now = Date.now();
    const targets: PlacementTarget[] = [];
    for (const host of federation.lifecycle.list()) {
      const hostId = String(host.hostId);
      if (
        host.through === "hub" ||
        host.state !== "ready" ||
        !federation.lifecycle.mutationDecision(hostId, THREAD_REMOTE_ACTION.createCheckout).allowed
      )
        continue;
      const reading = readings.current.get(hostId);
      const base = {
        hostId,
        name: host.displayName,
        availability: history.current[hostId],
        snapshot: reading?.snapshot,
      };
      if (hostId === localId) {
        if (availableHere) targets.push({ ...base, projectId: String(project.id) });
        continue;
      }
      const bridge = federation.transports.get(hostId)?.bridge;
      if (
        !reading?.connection ||
        reading.connection.state() !== "ready" ||
        now - reading.observed > PLACEMENT_INTERVAL_MS * 2 ||
        bridge?.connection() !== reading.connection
      )
        continue;
      for (const remote of remoteProjects) {
        if (
          remote.hostId === hostId &&
          remote.bridge === bridge &&
          isCode(remote.project) &&
          canLinkProjects(project, remote.project)
        ) {
          targets.push({ ...base, projectId: String(remote.project.id) });
        }
      }
    }
    return chooseProjectPlacement(preferences, String(project.id), targets, now, manual);
  }
  return {
    computers,
    projects,
    remoteProjects,
    setChoosingLinks,
    preferences,
    availabilityByHost,
    save,
    error,
    choose,
  };
}

export const ThreadPlacementContext = createContext<
  ReturnType<typeof useThreadPlacement> | undefined
>(undefined);

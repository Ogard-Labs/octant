import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { AggregateId } from "@octant/contracts";
import type { CloudMachinesRefusalReason } from "@octant/contracts/cloud-machines";
import type {
  ServerProjectCloudMachine,
  ServerProjectCodeBinding,
} from "@octant/contracts/server-projects";
import type { BindingRevisionId, ProjectId, ProjectAction } from "@octant/contracts/projects";
import type { ComposerProjectEntry } from "./ComposerProjectSelector";

/**
 * The checkout and folder Projects bound to a folder on one of the person's registered
 * servers, as the host's server Project catalog lists them. Canonical:
 * docs/design/server-projects.md.
 *
 * The window only shows what the host reported. It grants nothing: the host
 * binds the window, creates the thread, and refuses whatever a server Project
 * does not take.
 */
export interface ServerCheckoutProject {
  readonly projectId: ProjectId;
  readonly name: string;
  /** `alias:folder`, or the folder alone once the server left the registry. */
  readonly location: string;
  /** The registered server's alias; absent once the server left the registry. */
  readonly serverName?: string;
  readonly folder?: string;
  readonly actions?: ReadonlyArray<ProjectAction>;
  /** A checkout Project's own folder checkout, as the host derives it; a routine there binds it. */
  readonly codeBinding?: ServerProjectCodeBinding;
  /** The cloud machine behind this server Project, as the provider last reported it. */
  readonly cloudMachine?: ServerProjectCloudMachine;
}

export type CloudMachineProjectWakeState =
  | { readonly kind: "waking" }
  | {
      readonly kind: "failed";
      readonly reason?: CloudMachinesRefusalReason | undefined;
      readonly message: string;
    };

/** A folder Project on a server, with the binding its folder threads are created against. */
export interface ServerFolderProject extends ServerCheckoutProject {
  readonly bindingRevisionId: BindingRevisionId;
  readonly developerToolsEnabled?: boolean;
}

export interface ServerCheckoutProjects {
  /**
   * Whether the catalog above is an answer: `loading` before the first read and
   * `failed` after a read that did not succeed, when both lists are empty because
   * nothing is known, not because no Project is on a server. Absent means ready.
   */
  readonly catalog?: "loading" | "ready" | "failed";
  readonly projects: ReadonlyArray<ServerCheckoutProject>;
  readonly folderProjects: ReadonlyArray<ServerFolderProject>;
  /**
   * Every bound server Project across Code and Work (including Work entries
   * without a thread-creation binding revision), for Project-level tools and wake status.
   */
  readonly allProjects?: ReadonlyArray<
    ServerCheckoutProject & {
      readonly mode: FolderBoundRoute;
      readonly developerToolsEnabled?: boolean;
    }
  >;
  /** Reads the host again, as after the person binds a folder in Settings. */
  readonly refresh: () => void;
  /** Live wake-on-open status per server Project id while a suspended cloud machine wakes. */
  readonly cloudMachineWake?: Readonly<Record<string, CloudMachineProjectWakeState>>;
  /** Wakes a suspended cloud machine when the person opens its server Project. */
  readonly wakeCloudMachine?: (
    projectId: ProjectId,
    options?: {
      readonly observedAt?: string | undefined;
      readonly force?: boolean | undefined;
    },
  ) => void;
  /** Refreshes a waking cloud machine's state from its provider. */
  readonly refreshCloudMachine?: (projectId: ProjectId, machineId: AggregateId) => void;
}

const NONE: ServerCheckoutProjects = {
  catalog: "ready",
  projects: [],
  folderProjects: [],
  refresh: () => undefined,
};

/** What every surface of a window reads; one source per window polls the host. */
export const ServerCodeProjectsContext = createContext<ServerCheckoutProjects>(NONE);

export function useServerCodeProjects(): ServerCheckoutProjects {
  return useContext(ServerCodeProjectsContext);
}

export function serverCodeProjectFor<Project extends ServerCheckoutProject>(
  projects: ReadonlyArray<Project>,
  projectId: ProjectId | string | undefined,
): Project | undefined {
  if (projectId === undefined) return undefined;
  return projects.find((project) => String(project.projectId) === String(projectId));
}

/** The catalog changes outside any request this window makes (Settings binds a folder). */
const SERVER_PROJECT_REFRESH_MS = 15_000;

/** Reads the server Projects and the registry that names their servers. */
export function useServerCodeProjectsSource(
  client: Pick<ServerProjectsClient, "read" | "cloudMachinesCommand"> | undefined,
  servers: Pick<ShieldServersClient, "read"> | undefined,
): ServerCheckoutProjects {
  const [projects, setProjects] = useState<ReadonlyArray<ServerCheckoutProject>>([]);
  const [folderProjects, setWorkProjects] = useState<ReadonlyArray<ServerFolderProject>>([]);
  const [allProjects, setAllProjects] = useState<
    ReadonlyArray<
      ServerCheckoutProject & {
        readonly mode: FolderBoundRoute;
        readonly developerToolsEnabled?: boolean;
      }
    >
  >([]);
  const [catalog, setCatalog] = useState<"loading" | "ready" | "failed">("loading");
  const [revision, setRevision] = useState(0);
  const [cloudMachineWake, setCloudMachineWake] = useState<
    Readonly<Record<string, CloudMachineProjectWakeState>>
  >({});
  const attemptedWakeRef = useRef<Map<string, string>>(new Map());
  const inFlightWakeRef = useRef<Set<string>>(new Set());
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  useEffect(() => {
    if (client === undefined) {
      setProjects([]);
      setWorkProjects([]);
      setAllProjects([]);
      setCatalog("ready");
      setCloudMachineWake({});
      attemptedWakeRef.current.clear();
      inFlightWakeRef.current.clear();
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const [view, registry] = await Promise.all([
          client.read(controller.signal),
          servers === undefined
            ? Promise.resolve(undefined)
            : servers.read(undefined, controller.signal).catch(() => undefined),
        ]);
        if (controller.signal.aborted) return;
        const aliases = new Map(
          (registry?.servers ?? []).map((server) => [String(server.serverId), server.alias]),
        );
        const entryOf = (project: (typeof view.projects)[number]): ServerCheckoutProject => {
          const alias = aliases.get(String(project.serverId));
          return {
            projectId: project.id,
            name: project.name,
            location: alias === undefined ? project.folder : `${alias}:${project.folder}`,
            folder: project.folder,
            ...(alias === undefined ? {} : { serverName: alias }),
            ...(project.actions === undefined ? {} : { actions: project.actions }),
            ...(project.cloudMachine === undefined ? {} : { cloudMachine: project.cloudMachine }),
          };
        };
        // A folder Project on a server holds folder threads, never Code ones.
        const next = view.projects
          .filter((project) => project.mode !== THREAD_ROUTE.folder)
          .map((project): ServerCheckoutProject => ({
            ...entryOf(project),
            ...(project.codeBinding === undefined ? {} : { codeBinding: project.codeBinding }),
          }));
        const nextWork = view.projects.flatMap((project): ReadonlyArray<ServerFolderProject> =>
          project.mode === THREAD_ROUTE.folder && project.workBindingRevisionId !== undefined
            ? [
                {
                  ...entryOf(project),
                  bindingRevisionId: project.workBindingRevisionId,
                  ...(project.developerTools === undefined
                    ? {}
                    : { developerToolsEnabled: project.developerTools.enabled }),
                },
              ]
            : [],
        );
        const nextAll = view.projects.map((project) => ({
          ...entryOf(project),
          mode: project.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
          ...(project.developerTools === undefined
            ? {}
            : { developerToolsEnabled: project.developerTools.enabled }),
        }));
        // An unchanged answer keeps its identity, so a poll that found nothing
        // new re-renders nothing that reads it.
        setProjects((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
        setWorkProjects((previous) =>
          JSON.stringify(previous) === JSON.stringify(nextWork) ? previous : nextWork,
        );
        setAllProjects((previous) =>
          JSON.stringify(previous) === JSON.stringify(nextAll) ? previous : nextAll,
        );
        setCatalog("ready");
      } catch {
        if (controller.signal.aborted) return;
        setCatalog("failed");
        setProjects((previous) => (previous.length === 0 ? previous : []));
        setWorkProjects((previous) => (previous.length === 0 ? previous : []));
        setAllProjects((previous) => (previous.length === 0 ? previous : []));
      }
    })();
    return () => controller.abort();
  }, [client, servers, revision]);
  useEffect(() => {
    if (client === undefined) return;
    const stopRefresh = scheduleVisibleInterval(refresh, SERVER_PROJECT_REFRESH_MS);
    return () => stopRefresh();
  }, [client, refresh]);
  useEffect(() => {
    // Only discard wake state when the host catalog actually answered: a failed
    // read empties `projects` and `folderProjects` temporarily and must not erase
    // a wake refusal or trap the composer in a silent waking notice on recovery.
    if (catalog !== "ready") return;
    setCloudMachineWake((current) => {
      const keys = Object.keys(current);
      if (keys.length === 0) return current;
      const all = allProjects.length > 0 ? allProjects : [...projects, ...folderProjects];
      let changed = false;
      const next: Record<string, CloudMachineProjectWakeState> = {};
      for (const key of keys) {
        const state = current[key];
        if (state === undefined) continue;
        const entry = all.find((candidate) => String(candidate.projectId) === key);
        const awake =
          entry === undefined ||
          entry.cloudMachine === undefined ||
          entry.cloudMachine.state === "running";
        if (awake && !inFlightWakeRef.current.has(key)) {
          attemptedWakeRef.current.delete(key);
          changed = true;
          continue;
        }
        next[key] = state;
      }
      return changed ? next : current;
    });
  }, [allProjects, catalog, projects, folderProjects]);
  const cloudMachinesCommand = client?.cloudMachinesCommand;
  const wakeCloudMachine = useMemo(() => {
    if (cloudMachinesCommand === undefined) return undefined;
    return (
      projectId: ProjectId,
      options?: {
        readonly observedAt?: string | undefined;
        readonly force?: boolean | undefined;
      },
    ) => {
      const key = String(projectId);
      if (inFlightWakeRef.current.has(key)) return;
      if (
        options?.force !== true &&
        options?.observedAt !== undefined &&
        attemptedWakeRef.current.get(key) === options.observedAt
      ) {
        return;
      }
      if (options?.observedAt !== undefined) {
        attemptedWakeRef.current.set(key, options.observedAt);
      }
      inFlightWakeRef.current.add(key);
      setCloudMachineWake((current) => ({ ...current, [key]: { kind: "waking" } }));
      void (async () => {
        try {
          const result = await cloudMachinesCommand({
            kind: "wake-cloud-machine-for-project",
            projectId,
          });
          if (result.kind === "cloud-machines-updated") {
            setCloudMachineWake((current) => {
              if (!(key in current)) return current;
              const { [key]: _removed, ...rest } = current;
              return rest;
            });
            refresh();
          } else if (result.kind === "cloud-machines-refused") {
            setCloudMachineWake((current) => ({
              ...current,
              [key]: { kind: "failed", reason: result.reason, message: result.message },
            }));
            refresh();
          } else {
            setCloudMachineWake((current) => {
              if (!(key in current)) return current;
              const { [key]: _removed, ...rest } = current;
              return rest;
            });
            refresh();
          }
        } catch {
          setCloudMachineWake((current) => ({
            ...current,
            [key]: { kind: "failed", message: "This cloud computer could not be woken." },
          }));
        } finally {
          inFlightWakeRef.current.delete(key);
        }
      })();
    };
  }, [cloudMachinesCommand, refresh]);
  const refreshCloudMachine = useMemo(() => {
    if (cloudMachinesCommand === undefined) return undefined;
    return (projectId: ProjectId, machineId: AggregateId) => {
      const key = String(projectId);
      if (inFlightWakeRef.current.has(key)) return;
      inFlightWakeRef.current.add(key);
      setCloudMachineWake((current) => ({ ...current, [key]: { kind: "waking" } }));
      void (async () => {
        try {
          const result = await cloudMachinesCommand({
            kind: "refresh-cloud-machine",
            machineId,
          });
          if (result.kind === "cloud-machines-refused") {
            setCloudMachineWake((current) => ({
              ...current,
              [key]: { kind: "failed", reason: result.reason, message: result.message },
            }));
          } else {
            setCloudMachineWake((current) => {
              if (!(key in current)) return current;
              const { [key]: _removed, ...rest } = current;
              return rest;
            });
          }
          refresh();
        } catch {
          setCloudMachineWake((current) => ({
            ...current,
            [key]: { kind: "failed", message: "The cloud computer status could not be checked." },
          }));
        } finally {
          inFlightWakeRef.current.delete(key);
        }
      })();
    };
  }, [cloudMachinesCommand, refresh]);
  return useMemo(
    () => ({
      catalog,
      projects,
      folderProjects,
      allProjects,
      refresh,
      cloudMachineWake,
      ...(wakeCloudMachine === undefined ? {} : { wakeCloudMachine }),
      ...(refreshCloudMachine === undefined ? {} : { refreshCloudMachine }),
    }),
    [
      catalog,
      projects,
      folderProjects,
      allProjects,
      refresh,
      cloudMachineWake,
      wakeCloudMachine,
      refreshCloudMachine,
    ],
  );
}

/** The composer's Project picker rows for the server Projects. */
export function serverProjectEntries(
  projects: ReadonlyArray<ServerCheckoutProject>,
): ReadonlyArray<ComposerProjectEntry> {
  return projects.map((project) => ({
    kind: "server-project",
    projectId: project.projectId,
    displayName: project.name,
    location: project.location,
  }));
}

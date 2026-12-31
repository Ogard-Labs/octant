import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectAction, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  ServerCodeProjectsContext,
  useServerCodeProjects,
  useServerCodeProjectsSource,
} from "../projects/serverProjectEntries";
import { useProjectController } from "../projects/useProjectController";
import { StartQuickTools, StartQuickToolsContext } from "../shell/StartQuickTools";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { Play } from "../ui/icons";
import { RemoteServerProjectVitals } from "./RemoteThreadTools";

const LazyProjectActionRunDialog = lazy(async () => ({
  default: (await import("../projects/ProjectActionRunDialog")).ProjectActionRunDialog,
}));

export interface RemoteProjectToolsProps {
  readonly mode: FolderBoundRoute;
  readonly projectClient: ProjectClient;
  readonly projectTerminalClient: ProjectTerminalClient;
  readonly projectBrowserClient: ProjectBrowserClient;
  readonly serverProjectsClient?: Pick<ServerProjectsClient, "read" | "cloudMachinesCommand"> &
    Partial<Pick<ServerProjectsClient, "resources">>;
  readonly serverResources?: ServerProjectsClient["resources"];
  /** Read-only paired sessions never see or trigger Project tools or saved actions. */
  readonly readOnly?: boolean;
}

/**
 * A Project's own terminal, saved actions, and browser on a browser the host's
 * own person paired at Full: a shell in any local or server Project's folder,
 * its saved Project actions opened through the host-resolved review dialog, the
 * Project's running shells to pick up from wherever the person opened them, and
 * the device's own Private page, through the Project tools list. The host
 * decides everything that matters (the Project is active, a folder Project's
 * Developer tools are on, which shells this device may pick up, a shell it
 * opened ends when it is revoked and not when its panel closes, a profile page
 * stays at a window); the shell mounts this for no other session.
 */
export function RemoteProjectTools(props: RemoteProjectToolsProps) {
  const projects = useProjectController({ activeMode: props.mode, client: props.projectClient });
  const contextServerProjects = useServerCodeProjects();
  const standaloneServerProjects = useServerCodeProjectsSource(
    props.readOnly === true ? undefined : props.serverProjectsClient,
    undefined,
  );
  const serverProjects =
    props.serverProjectsClient === undefined ? contextServerProjects : standaloneServerProjects;
  const choices = useMemo(() => {
    const local = projects.projects
      .filter(
        (project): project is Extract<ProjectSummary, { readonly type: FolderBoundRoute }> =>
          project.type !== THREAD_ROUTE.text &&
          project.type === props.mode &&
          project.lifecycle === "active" &&
          project.origin !== "scratch",
      )
      .map((project) => ({
        id: project.id,
        label: project.name,
        isServer: false,
        actions:
          project.type === THREAD_ROUTE.checkout || project.developerTools?.enabled === true
            ? (project.actions ?? [])
            : [],
      }));
    const onServer =
      serverProjects.allProjects !== undefined
        ? serverProjects.allProjects
            .filter((project) => project.mode === props.mode)
            .map((project) => ({
              id: project.projectId,
              label: `${project.name} (Server)`,
              isServer: true,
              actions:
                project.mode === THREAD_ROUTE.checkout || project.developerToolsEnabled === true
                  ? (project.actions ?? [])
                  : [],
            }))
        : props.mode === THREAD_ROUTE.folder
          ? serverProjects.folderProjects.map((project) => ({
              id: project.projectId,
              label: `${project.name} (Server)`,
              isServer: true,
              actions: project.developerToolsEnabled === true ? (project.actions ?? []) : [],
            }))
          : serverProjects.projects.map((project) => ({
              id: project.projectId,
              label: `${project.name} (Server)`,
              isServer: true,
              actions: project.actions ?? [],
            }));
    return [...local, ...onServer];
  }, [
    projects.projects,
    props.mode,
    serverProjects.allProjects,
    serverProjects.projects,
    serverProjects.folderProjects,
  ]);
  const [chosen, setChosen] = useState<ProjectId>();
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const selected = choices.find((project) => project.id === chosen) ?? choices[0];
  const projectId = selected?.id;
  const selectedServerProjectId = selected?.isServer === true ? selected.id : undefined;
  const serverResources = props.serverResources ?? props.serverProjectsClient?.resources;
  const savedActions = selected?.actions ?? [];
  const [activeAction, setActiveAction] = useState<{
    readonly projectId: ProjectId;
    readonly action: ProjectAction;
  }>();
  useEffect(() => {
    setActiveAction(undefined);
    setVitalsOpen(false);
  }, [projectId]);
  const actionTarget = useMemo(
    () =>
      activeAction === undefined
        ? undefined
        : { projectId: activeAction.projectId, actionId: activeAction.action.id },
    [activeAction],
  );
  const services = useMemo(
    () => ({
      hostId: LOCAL_HOST_ID,
      projectTerminalClient: props.projectTerminalClient,
      projectBrowserClient: props.projectBrowserClient,
      shownOn: "paired-browser" as const,
    }),
    [props.projectTerminalClient, props.projectBrowserClient],
  );
  if (props.readOnly === true || choices.length === 0) return null;

  const quickTools =
    projectId === undefined ? null : (
      <StartQuickToolsContext.Provider value={services}>
        <StartQuickTools
          key={String(projectId)}
          note="A terminal keeps running when you close it here. Stop terminal ends it."
          projectId={projectId}
        />
      </StartQuickToolsContext.Provider>
    );

  return (
    <section aria-label="Project tools" className="remote-shell__device-panel">
      <h2 className="remote-shell__section-title">Project tools</h2>
      <span className="text-xs text-muted-foreground">
        Your terminals, saved actions, and Private browser page in a Project on this computer
      </span>
      <OctantSelectField
        aria-label="Project"
        onValueChange={(next) => {
          const match = choices.find((project) => String(project.id) === next);
          if (match !== undefined) setChosen(match.id);
        }}
        options={choices.map((project) => ({ id: String(project.id), label: project.label }))}
        value={projectId === undefined ? "" : String(projectId)}
      />
      {props.serverProjectsClient === undefined ? (
        quickTools
      ) : (
        <ServerCodeProjectsContext.Provider value={standaloneServerProjects}>
          {quickTools}
        </ServerCodeProjectsContext.Provider>
      )}
      {selectedServerProjectId !== undefined && serverResources !== undefined ? (
        <div className="flex flex-col gap-2">
          <div>
            <OctantButton
              aria-expanded={vitalsOpen}
              aria-pressed={vitalsOpen}
              onClick={() => setVitalsOpen((open) => !open)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Vitals
            </OctantButton>
          </div>
          {vitalsOpen ? (
            <RemoteServerProjectVitals
              projectId={selectedServerProjectId}
              resources={serverResources}
            />
          ) : null}
        </div>
      ) : null}
      {projectId === undefined || savedActions.length === 0 ? null : (
        <div aria-label="Saved actions" className="flex flex-wrap gap-1" role="group">
          {savedActions.map((action) => (
            <OctantButton
              key={String(action.id)}
              onClick={() => setActiveAction({ projectId, action })}
              size="sm"
              title={action.command}
              type="button"
              variant="secondary"
            >
              <Play aria-hidden="true" size={12} />
              {action.name}
            </OctantButton>
          ))}
        </div>
      )}
      <OctantDialogPresence>
        {activeAction === undefined || actionTarget === undefined ? null : (
          <Suspense fallback={null}>
            <LazyProjectActionRunDialog
              client={props.projectTerminalClient}
              key={`${String(activeAction.projectId)}:${String(activeAction.action.id)}`}
              onClose={() => setActiveAction(undefined)}
              open
              storageKey={`octant:remote-project-action:${String(activeAction.projectId)}:${String(activeAction.action.id)}`}
              target={actionTarget}
            />
          </Suspense>
        )}
      </OctantDialogPresence>
    </section>
  );
}

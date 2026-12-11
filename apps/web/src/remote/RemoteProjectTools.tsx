import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import { useMemo, useState } from "react";
import {
  ServerCodeProjectsContext,
  useServerCodeProjects,
  useServerCodeProjectsSource,
} from "../projects/serverProjectEntries";
import { useProjectController } from "../projects/useProjectController";
import { StartQuickTools, StartQuickToolsContext } from "../shell/StartQuickTools";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface RemoteProjectToolsProps {
  readonly mode: "work" | "code";
  readonly projectClient: ProjectClient;
  readonly projectTerminalClient: ProjectTerminalClient;
  readonly projectBrowserClient: ProjectBrowserClient;
  readonly serverProjectsClient?: Pick<ServerProjectsClient, "read" | "cloudMachinesCommand">;
}

/**
 * A Project's own terminal and browser, on a browser the host's own person
 * paired: a shell in any local or server Project's folder, the Project's
 * running shells to pick up from wherever the person opened them, and the
 * device's own Private page, through the Project tools list. The host decides
 * everything that matters (the Project is active, a Work Project's Developer
 * tools are on, which shells this device may pick up, a shell it opened ends
 * when it is revoked and not when its panel closes, a profile page stays at a
 * window); the shell mounts
 * this for no other session.
 */
export function RemoteProjectTools(props: RemoteProjectToolsProps) {
  const projects = useProjectController({ activeMode: props.mode, client: props.projectClient });
  const contextServerProjects = useServerCodeProjects();
  const standaloneServerProjects = useServerCodeProjectsSource(
    props.serverProjectsClient,
    undefined,
  );
  const serverProjects =
    props.serverProjectsClient === undefined ? contextServerProjects : standaloneServerProjects;
  const choices = useMemo(() => {
    const local = projects.projects
      .filter((project) => project.type === props.mode && project.lifecycle === "active")
      .map((project) => ({ id: project.id, label: project.name }));
    const modeServerProjects =
      serverProjects.allProjects !== undefined
        ? serverProjects.allProjects.filter((project) => project.mode === props.mode)
        : props.mode === "work"
          ? serverProjects.workProjects
          : serverProjects.projects;
    const onServer = modeServerProjects.map((project) => ({
      id: project.projectId,
      label: `${project.name} (Server)`,
    }));
    return [...local, ...onServer];
  }, [
    projects.projects,
    props.mode,
    serverProjects.allProjects,
    serverProjects.projects,
    serverProjects.workProjects,
  ]);
  const [chosen, setChosen] = useState<ProjectId>();
  const projectId = choices.find((project) => project.id === chosen)?.id ?? choices[0]?.id;
  const services = useMemo(
    () => ({
      hostId: LOCAL_HOST_ID,
      projectTerminalClient: props.projectTerminalClient,
      projectBrowserClient: props.projectBrowserClient,
      shownOn: "paired-browser" as const,
    }),
    [props.projectTerminalClient, props.projectBrowserClient],
  );
  if (choices.length === 0) return null;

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
        Your terminals and Private browser page in a Project on this computer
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
    </section>
  );
}

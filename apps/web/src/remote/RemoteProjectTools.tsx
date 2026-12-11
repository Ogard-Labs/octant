import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import type { ServerProjectEntry } from "@octant/contracts/server-projects";
import { useEffect, useMemo, useState } from "react";
import { useProjectController } from "../projects/useProjectController";
import { StartQuickTools, StartQuickToolsContext } from "../shell/StartQuickTools";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RemoteServerProjectVitals } from "./RemoteThreadTools";

export interface RemoteProjectToolsProps {
  readonly mode: "work" | "code";
  readonly projectClient: ProjectClient;
  readonly projectTerminalClient: ProjectTerminalClient;
  readonly projectBrowserClient: ProjectBrowserClient;
  readonly serverProjectsClient?: Pick<ServerProjectsClient, "read"> &
    Partial<Pick<ServerProjectsClient, "resources">>;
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
  const [serverProjects, setServerProjects] = useState<ReadonlyArray<ServerProjectEntry>>([]);
  useEffect(() => {
    const reader = props.serverProjectsClient;
    if (reader === undefined) {
      setServerProjects([]);
      return;
    }
    const abort = new AbortController();
    void reader
      .read(abort.signal)
      .then((view) => {
        if (!abort.signal.aborted) setServerProjects(view.projects);
      })
      .catch(() => {
        if (!abort.signal.aborted) setServerProjects([]);
      });
    return () => abort.abort();
  }, [props.serverProjectsClient]);
  const choices = useMemo(() => {
    const local = projects.projects
      .filter((project) => project.type === props.mode && project.lifecycle === "active")
      .map((project) => ({ id: project.id, label: project.name }));
    const onServer = serverProjects
      .filter((project) => (project.mode ?? "code") === props.mode)
      .map((project) => ({ id: project.id, label: `${project.name} (Server)` }));
    return [...local, ...onServer];
  }, [projects.projects, props.mode, serverProjects]);
  const [chosen, setChosen] = useState<ProjectId>();
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const projectId = choices.find((project) => project.id === chosen)?.id ?? choices[0]?.id;
  const selectedServerProject = serverProjects.find((project) => project.id === projectId);
  const serverResources = props.serverProjectsClient?.resources;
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
      {projectId === undefined ? null : (
        <StartQuickToolsContext.Provider value={services}>
          <StartQuickTools
            key={String(projectId)}
            note="A terminal keeps running when you close it here. Stop terminal ends it."
            projectId={projectId}
          />
        </StartQuickToolsContext.Provider>
      )}
      {selectedServerProject !== undefined && serverResources !== undefined ? (
        <div className="flex flex-col gap-2">
          <div>
            <OctantButton
              aria-expanded={vitalsOpen}
              aria-pressed={vitalsOpen}
              onClick={() => setVitalsOpen((open) => !open)}
              size="sm"
              type="button"
              variant="outline"
            >
              Vitals
            </OctantButton>
          </div>
          {vitalsOpen ? (
            <RemoteServerProjectVitals
              projectId={selectedServerProject.id}
              resources={serverResources}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

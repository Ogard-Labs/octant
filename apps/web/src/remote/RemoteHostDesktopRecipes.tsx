import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { DesktopRecipe, DesktopRecipeKeyChange } from "@octant/contracts/desktop-lease";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useCallback, useEffect, useState } from "react";
import { ProjectDesktopRecipeSection } from "../projects/ProjectDesktopRecipeSection";
import { DesktopSpendCapSettings } from "../settings/DesktopSpendCapSettings";
import { SettingsSection } from "../settings/primitives";
import { OctantSelectField } from "../ui/base/OctantSelect";

type DesktopRecipeProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

export interface RemoteHostDesktopRecipesProps {
  readonly projectClient?: Pick<ProjectClient, "bootstrap" | "executeProject">;
  readonly desktopClient?: Pick<DesktopPaneClient, "request">;
}

/**
 * checkout Project disposable desktop recipes and host-wide monthly spend cap on a
 * browser the host's own person paired at Full. The host accepts recipe and
 * spend-cap changes from a local window or a Full host-person paired device
 * and journals the device as the actor.
 */
export function RemoteHostDesktopRecipes(props: RemoteHostDesktopRecipesProps) {
  const { projectClient, desktopClient } = props;
  const [projects, setProjects] = useState<ReadonlyArray<DesktopRecipeProjectSummary>>([]);
  const [loaded, setLoaded] = useState(projectClient === undefined);
  const [selectedId, setSelectedId] = useState<string>();

  const reload = useCallback(async () => {
    if (projectClient === undefined) {
      setLoaded(true);
      return;
    }
    try {
      const bootstrap = await projectClient.bootstrap();
      const desktopProjects = bootstrap.active.filter(
        (project): project is DesktopRecipeProjectSummary =>
          (project.type === THREAD_ROUTE.checkout || project.type === THREAD_ROUTE.folder) &&
          project.lifecycle === "active",
      );
      setProjects(desktopProjects);
    } catch {
      // Leave the previous project list if bootstrap fails.
    } finally {
      setLoaded(true);
    }
  }, [projectClient]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const activeProject =
    projects.find((project) => String(project.id) === selectedId) ?? projects[0];

  const handleChange = useCallback(
    async (recipe: DesktopRecipe | null, key?: DesktopRecipeKeyChange): Promise<boolean> => {
      if (activeProject === undefined || projectClient === undefined) return false;
      const isWork = activeProject.type === THREAD_ROUTE.folder;
      const result = await projectClient.executeProject({
        kind: isWork ? "change-work-project-desktop-recipe" : "change-code-project-desktop-recipe",
        projectId: activeProject.id,
        expectedVersion: activeProject.version,
        recipe,
        ...(key === undefined ? {} : { key }),
      });
      if (
        result.kind !==
        (isWork ? "work-project-desktop-recipe-changed" : "code-project-desktop-recipe-changed")
      ) {
        return false;
      }
      await reload();
      return true;
    },
    [activeProject, projectClient, reload],
  );

  return (
    <div className="flex min-w-0 flex-col gap-3" id="settings-remote-desktop-recipes">
      {desktopClient === undefined ? null : <DesktopSpendCapSettings client={desktopClient} />}
      {projectClient === undefined ? null : !loaded ? (
        <SettingsSection title="Desktop recipes">
          <p className="text-xs text-muted-foreground">Loading Projects…</p>
        </SettingsSection>
      ) : activeProject === undefined ? (
        <SettingsSection title="Desktop recipes">
          <p className="text-xs text-muted-foreground">
            No Projects with folders on this computer yet.
          </p>
        </SettingsSection>
      ) : (
        <SettingsSection
          description="Choose the disposable desktop provider, screen size, and lease limits each Project with a folder uses."
          title="Desktop recipes"
        >
          {projects.length > 1 ? (
            <OctantSelectField
              aria-label="Project"
              onValueChange={setSelectedId}
              options={projects.map((project) => ({
                id: String(project.id),
                label: project.name,
              }))}
              value={String(activeProject.id)}
            />
          ) : null}
          <ProjectDesktopRecipeSection
            {...(desktopClient === undefined ? {} : { client: desktopClient })}
            key={String(activeProject.id)}
            onChange={handleChange}
            project={activeProject}
          />
        </SettingsSection>
      )}
    </div>
  );
}

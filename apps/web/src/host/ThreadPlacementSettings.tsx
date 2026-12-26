import { type ReactNode, useContext, useEffect, useState } from "react";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantButton } from "../ui/base/OctantButton";
import { availabilityDescription, placements } from "./threadPlacement";
import { canLinkProjects, ThreadPlacementContext } from "./useThreadPlacement";

/** `extraRow` is a row of this computer's own, such as preparing to shut down, that belongs with the choice of where threads run. */
export function ThreadPlacementSettings({ extraRow }: { readonly extraRow?: ReactNode } = {}) {
  const placement = useContext(ThreadPlacementContext);
  const [selected, setSelected] = useState<string>();
  const setChoosingLinks = placement?.setChoosingLinks;
  const choosing =
    placement?.preferences.enabled &&
    placement.projects.length > 0 &&
    placement.computers.some((host) => host.kind === "remote");
  useEffect(() => {
    if (!choosing || !setChoosingLinks) return;
    setChoosingLinks(true);
    return () => setChoosingLinks(false);
  }, [choosing, setChoosingLinks]);
  if (!placement) return null;
  const { preferences, computers, projects, remoteProjects, save, error } = placement;
  const { enabled, links } = preferences;
  const project = projects.find((item) => item.id === selected) ?? projects[0];
  const remotes = computers.filter((host) => host.kind === "remote");
  const obsolete = links.filter(
    (link) =>
      !remotes.some((host) => host.hostId === link.hostId) ||
      !projects.some((item) => item.id === link.projectId),
  );
  return (
    <SettingsSection
      title="Load balancing"
      description="New threads favor computers with free CPU and memory that are usually reachable. Availability is estimated from connections observed on this device while the window is visible."
    >
      <div className="setgroup">
        <SettingRow
          settingId="placement-enabled"
          label="Choose automatically"
          scope="app"
          description="Choose among linked Projects using each computer’s own permissions and provider."
        >
          <OctantSwitch
            label="Choose automatically"
            checked={enabled}
            onCheckedChange={(value) => save({ ...preferences, enabled: value })}
          />
        </SettingRow>
        {extraRow}
        {enabled ? (
          <>
            {computers.map((host) => (
              <SettingRow
                key={host.hostId}
                settingId={`placement-${host.hostId}`}
                scope="app"
                label={host.displayName}
                description={[
                  availabilityDescription(placement.availabilityByHost[host.hostId]),
                  host.state !== "ready"
                    ? "Skipped while unavailable."
                    : preferences.computers[host.hostId] === "manual-only"
                      ? "Only used when you choose it."
                      : undefined,
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <OctantSelectField
                  aria-label={`Preference for ${host.displayName}`}
                  value={preferences.computers[host.hostId] ?? "normal"}
                  options={placements}
                  onValueChange={(id) => {
                    const choice = placements.find((option) => option.id === id);
                    if (choice)
                      save({
                        ...preferences,
                        computers: { ...preferences.computers, [host.hostId]: choice.id },
                      });
                  }}
                />
              </SettingRow>
            ))}
            {project && remotes.length > 0 ? (
              <>
                <SettingRow
                  settingId="placement-project"
                  scope="app"
                  label="Link a Project"
                  description="Choose a Project on this computer, then match it to a Project on each other computer."
                >
                  <OctantSelectField
                    aria-label="Project on this computer"
                    value={project.id}
                    options={projects.map((item) => ({ id: item.id, label: item.name }))}
                    onValueChange={setSelected}
                  />
                </SettingRow>
                {remotes.map((host) => {
                  const hostId = String(host.hostId);
                  const projectId = String(project.id);
                  const match = links.find(
                    (link) => link.hostId === hostId && link.projectId === projectId,
                  );
                  const options = remoteProjects.flatMap((remote) =>
                    remote.hostId === hostId &&
                    host.state === "ready" &&
                    remote.project.type === "code" &&
                    remote.project.lifecycle === "active" &&
                    canLinkProjects(project, remote.project)
                      ? [{ id: String(remote.project.id), label: remote.project.name }]
                      : [],
                  );
                  if (match && !options.some((option) => option.id === match.linkedProjectId)) {
                    options.push({
                      id: match.linkedProjectId,
                      label: "Linked Project unavailable",
                    });
                  }
                  return (
                    <SettingRow
                      key={hostId}
                      settingId={`placement-link-${hostId}`}
                      scope="app"
                      label={`${project.name} on ${host.displayName}`}
                    >
                      <OctantSelectField
                        aria-label={`Linked Project on ${host.displayName}`}
                        value={match?.linkedProjectId ?? ""}
                        options={[{ id: "", label: "Not linked" }, ...options]}
                        disabled={options.length === 0}
                        onValueChange={(linkedProjectId) => {
                          const kept = links.filter(
                            (link) => link.hostId !== hostId || link.projectId !== projectId,
                          );
                          save({
                            ...preferences,
                            links: linkedProjectId
                              ? [...kept, { hostId, projectId, linkedProjectId }]
                              : kept,
                          });
                        }}
                      />
                    </SettingRow>
                  );
                })}
              </>
            ) : (
              <SettingsState kind="empty">
                Pair a computer and add a Project for general threads to link Projects.
              </SettingsState>
            )}
            {obsolete.length > 0 ? (
              <SettingRow
                settingId="placement-forget"
                label="Missing computers or Projects"
                scope="app"
              >
                <OctantButton
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() =>
                    save({
                      ...preferences,
                      links: links.filter((item) => !obsolete.includes(item)),
                    })
                  }
                >
                  Remove unused links
                </OctantButton>
              </SettingRow>
            ) : null}
          </>
        ) : null}
      </div>
      {error !== undefined ? <SettingsState kind="error">{error}</SettingsState> : null}
    </SettingsSection>
  );
}

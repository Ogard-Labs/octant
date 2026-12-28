import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { CheckoutSettings } from "@octant/contracts/checkout-threads";
import type { PermissionMode } from "@octant/contracts/providers";
import type { ProjectId } from "@octant/contracts/projects";
import {
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  threadAccessOf,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";
import {
  codeProjectAgentsMayComment,
  codeProjectAgentsMayMerge,
  projectAgentsMayWriteMemory,
} from "@octant/domain/project-policy";
import { useEffect, useId, useState } from "react";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { PERMISSION_MODE_OPTIONS } from "../checkout/PermissionModePicker";
import {
  AGENT_MEMORY_WRITES_COPY,
  AGENT_MERGE_COPY,
  AGENT_PULL_REQUEST_COMMENTS_COPY,
  OWN_TOOLCHAIN_COPY,
} from "../projects/projectAuthorityCopy";
import { ProjectPermissionModeSection } from "../projects/ProjectPermissionModeSection";
import { KeptGenerationChoice } from "../projects/KeptGenerationChoice";
import { listedProjects } from "../projects/scratchProject";
import { useProjectController } from "../projects/useProjectController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { useFolderSettings } from "../folder/useFolderSettings";

const CODE_MODE_OPTIONS = PERMISSION_MODE_OPTIONS.map((option) => ({
  id: option.id,
  label: option.label,
}));

export interface RemoteAccessDefaultsProps {
  readonly checkoutThreadClient: Pick<CheckoutThreadClient, "bootstrap" | "execute">;
  readonly folderThreadClient: Pick<FolderThreadClient, "bootstrap" | "execute">;
  readonly projectClient: ProjectClient;
  readonly mode: FolderBoundRoute;
  /** False while the session is stale: the host would not hear a change. */
  readonly connected: boolean;
}

/**
 * The mode new threads start in, for this host and for each of the mode's
 * Projects, on a browser the host's own person paired. Such a device sets a
 * level as a local window does (maintainer decision, 2026-11-12), so the same
 * choices and the same one-time Full access warning are shown and nothing asks
 * for an unlock first. The shell mounts this for no other session: the host
 * refuses these commands from a restricted one.
 */
export function RemoteAccessDefaults(props: RemoteAccessDefaultsProps) {
  const projects = useProjectController({ activeMode: props.mode, client: props.projectClient });
  const boundProjects = listedProjects(projects.projects).filter(
    (project) => project.type !== THREAD_ROUTE.text,
  );

  return (
    <section aria-label="Default access" className="remote-shell__device-panel">
      <h2 className="remote-shell__section-title">Default access</h2>
      <span className="text-xs text-muted-foreground">New threads on this computer</span>
      {props.mode === THREAD_ROUTE.checkout ? (
        <CheckoutDefaultMode client={props.checkoutThreadClient} connected={props.connected} />
      ) : (
        <FolderDefaultMode client={props.folderThreadClient} connected={props.connected} />
      )}
      {boundProjects.map((project) => (
        <div className="flex flex-col gap-1" key={String(project.id)}>
          <span className="text-xs text-muted-foreground">{project.name}</span>
          <ProjectPermissionModeSection
            disabled={!props.connected}
            onChange={(mode, fullAccessSandbox) =>
              projects.setCodePermissionMode(project.id, mode, fullAccessSandbox ?? "keep")
            }
            project={project}
          />
          <ProjectStandingPermissions
            connected={props.connected}
            controller={projects}
            projectId={project.id}
          />
        </div>
      ))}
      {projects.errorMessage === undefined ? null : (
        <OctantAlert tone="warning">{projects.errorMessage}</OctantAlert>
      )}
    </section>
  );
}

/**
 * A Project's standing permissions, set as a window sets them: whether agents
 * write its memory, merge, or comment on pull requests without asking, and
 * whether a checkout Project runs its own toolchain. The host takes each only from
 * its own person, so the shell mounts this for no other session. Agents'
 * pushes to the default branch have no switch here or in a window, because no
 * agent tool pushes there yet.
 */
function ProjectStandingPermissions(props: {
  readonly controller: ReturnType<typeof useProjectController>;
  readonly projectId: ProjectId;
  readonly connected: boolean;
}) {
  const { controller, projectId } = props;
  // Each command asserts the Project version it read, so one switch waits for
  // another on the same Project, not only for itself.
  const [pending, setPending] = useState(false);
  const run = (change: Promise<boolean>) => {
    setPending(true);
    return change.finally(() => setPending(false));
  };
  const project = controller.projects.find((candidate) => candidate.id === projectId);
  if (project === undefined || project.lifecycle !== "active") return null;
  const toState = (enabled: boolean) => (enabled ? "enabled" : "disabled");
  return (
    <>
      <PermissionSwitch
        checked={projectAgentsMayWriteMemory(project)}
        description={AGENT_MEMORY_WRITES_COPY}
        disabled={!props.connected || pending}
        label="Agents may write Project memory without asking"
        onChange={(enabled) => void run(controller.setAgentMemoryWrites(projectId, enabled))}
      />
      {project.type !== THREAD_ROUTE.checkout ? null : (
        <>
          <PermissionSwitch
            checked={codeProjectAgentsMayMerge(project)}
            description={AGENT_MERGE_COPY}
            disabled={!props.connected || pending}
            label="Agents may merge"
            onChange={(enabled) =>
              void run(controller.setCodeAgentMerge(projectId, toState(enabled)))
            }
          />
          <PermissionSwitch
            checked={codeProjectAgentsMayComment(project)}
            description={AGENT_PULL_REQUEST_COMMENTS_COPY}
            disabled={!props.connected || pending}
            label="Agents may comment on pull requests"
            onChange={(enabled) =>
              void run(controller.setCodeAgentPullRequestComments(projectId, toState(enabled)))
            }
          />
          <PermissionSwitch
            checked={project.ownToolchain === "enabled"}
            description={OWN_TOOLCHAIN_COPY}
            disabled={!props.connected || pending}
            label="Use the Project's own toolchain"
            onChange={(enabled) =>
              void run(controller.setCodeOwnToolchain(projectId, toState(enabled)))
            }
          />
        </>
      )}
      {(["image", "video"] as const).map((media) => {
        const choice =
          media === "image" ? project.imageGenerationChoice : project.videoGenerationChoice;
        return choice === undefined ? null : (
          <KeptGenerationChoice
            disabled={!props.connected || pending}
            key={media}
            media={media}
            modelId={String(choice.modelId)}
            onAskAgain={() => run(controller.askAgainForGeneration(projectId, media))}
          />
        );
      })}
    </>
  );
}

/**
 * Retained image or video generation choices on active memory Projects, shown in
 * Chat mode for a Full person-paired browser only while a choice is kept so
 * the person can take it back with "Ask again".
 */
export function RemoteFolderlessGenerationDefaults(props: {
  readonly projectClient: ProjectClient;
  readonly connected: boolean;
}) {
  const projects = useProjectController({
    activeMode: THREAD_ROUTE.text,
    client: props.projectClient,
  });
  const [pendingProjectId, setPendingProjectId] = useState<string>();
  const keptProjects = projects.projects.filter(
    (project) =>
      project.type === THREAD_ROUTE.text &&
      project.lifecycle === "active" &&
      (project.imageGenerationChoice !== undefined || project.videoGenerationChoice !== undefined),
  );
  if (keptProjects.length === 0) return null;
  return (
    <section aria-label="Generation choices" className="remote-shell__device-panel">
      <h2 className="remote-shell__section-title">Generation choices</h2>
      {keptProjects.map((project) => (
        <div className="flex flex-col gap-1" key={String(project.id)}>
          <span className="text-xs text-muted-foreground">{project.name}</span>
          {(["image", "video"] as const).map((media) => {
            const choice =
              media === "image" ? project.imageGenerationChoice : project.videoGenerationChoice;
            return choice === undefined ? null : (
              <KeptGenerationChoice
                disabled={!props.connected || pendingProjectId === String(project.id)}
                key={media}
                media={media}
                modelId={String(choice.modelId)}
                onAskAgain={() => {
                  setPendingProjectId(String(project.id));
                  return projects
                    .askAgainForGeneration(project.id, media)
                    .finally(() => setPendingProjectId(undefined));
                }}
              />
            );
          })}
        </div>
      ))}
      {projects.errorMessage === undefined ? null : (
        <OctantAlert tone="warning">{projects.errorMessage}</OctantAlert>
      )}
    </section>
  );
}

function PermissionSwitch(props: {
  readonly checked: boolean;
  readonly label: string;
  readonly description: string;
  readonly disabled: boolean;
  readonly onChange: (enabled: boolean) => void;
}) {
  const descriptionId = useId();
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-col">
        <span className="text-xs">{props.label}</span>
        <span className="text-xs text-muted-foreground" id={descriptionId}>
          {props.description}
        </span>
      </div>
      <OctantSwitch
        checked={props.checked}
        describedBy={descriptionId}
        disabled={props.disabled}
        label={props.label}
        onCheckedChange={props.onChange}
      />
    </div>
  );
}

function DefaultModeSelect(props: {
  readonly options: ReadonlyArray<{ readonly id: PermissionMode; readonly label: string }>;
  readonly value: PermissionMode | undefined;
  readonly disabled: boolean;
  readonly message: string | undefined;
  readonly onChange: (mode: PermissionMode) => void;
}) {
  const warning = useFullAccessWarning("machine");
  return (
    <>
      <OctantSelectField
        aria-label="Default access for new threads"
        disabled={props.disabled || props.value === undefined}
        onValueChange={(next) => {
          const option = props.options.find((candidate) => candidate.id === next);
          if (option === undefined) return;
          warning.guard(option.id, () => props.onChange(option.id));
        }}
        options={props.options}
        value={props.value ?? ""}
      />
      {props.message === undefined ? null : (
        <OctantAlert tone="warning">{props.message}</OctantAlert>
      )}
      {warning.dialog}
    </>
  );
}

function FolderDefaultMode(props: {
  readonly client: Pick<FolderThreadClient, "bootstrap" | "execute">;
  readonly connected: boolean;
}) {
  const work = useFolderSettings(props.client);
  return (
    <DefaultModeSelect
      disabled={!props.connected || work.busy}
      message={work.message}
      onChange={(mode) => {
        void work.update({ defaultAccess: folderThreadAccessOfPermissionMode(mode) });
      }}
      options={CODE_MODE_OPTIONS}
      value={
        work.settings === undefined
          ? undefined
          : permissionModeOfFolderThreadAccess(work.settings.defaultAccess)
      }
    />
  );
}

function CheckoutDefaultMode(props: {
  readonly client: Pick<CheckoutThreadClient, "bootstrap" | "execute">;
  readonly connected: boolean;
}) {
  const { client } = props;
  const [settings, setSettings] = useState<CheckoutSettings>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    let current = true;
    void client
      .bootstrap()
      .then((bootstrap) => {
        if (current) setSettings(bootstrap.settings);
      })
      .catch(() => {
        if (current) setMessage("Default access could not be read from that computer.");
      });
    return () => {
      current = false;
    };
  }, [client]);

  async function change(mode: PermissionMode) {
    if (settings === undefined) return;
    const access = threadAccessOf(mode);
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await client.execute({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: settings.version,
        defaultExecutionPolicy: access.executionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        defaultAutoApprove: access.autoApprove,
        // The host drops the editor when an update leaves it out.
        ...(settings.externalEditor === undefined
          ? {}
          : { externalEditor: settings.externalEditor }),
      });
      if (result.kind === "settings-updated") setSettings(result.settings);
      else setMessage("That computer did not change default access.");
    } catch {
      // A refusal, or a version another window moved on from: read what the
      // host holds now, so the select shows the truth and the next pick is
      // sent against it.
      setMessage("That computer did not change default access.");
      await client
        .bootstrap()
        .then((bootstrap) => setSettings(bootstrap.settings))
        .catch(() => undefined);
    } finally {
      setSaving(false);
    }
  }

  return (
    <DefaultModeSelect
      disabled={!props.connected || saving}
      message={message}
      onChange={(mode) => void change(mode)}
      options={CODE_MODE_OPTIONS}
      value={
        settings === undefined
          ? undefined
          : permissionModeOf({
              executionPolicy: settings.defaultExecutionPolicy,
              autoApprove: settings.defaultAutoApprove,
            })
      }
    />
  );
}

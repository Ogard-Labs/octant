import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useSettingsDisplay } from "../privacy/displayMask";
import {
  ServerProjectPreviewTunnel,
  type ServerProjectRelayedPreviewOpener,
} from "./ServerProjectPreviewTunnel";
import { ServerProjectPortForward } from "./ServerProjectPortForward";
import {
  CLOUD_MACHINE_SUSPENDED_NOTICE,
  CloudMachinesSettings,
  type CloudMachinesClient,
} from "./CloudMachinesSettings";
import { ServerWorkProjectTerminal } from "./ServerWorkProjectTerminal";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { AggregateVersion, type AggregateId, type ProjectId } from "@octant/contracts";
import { Schema } from "effect";
import { ProjectActionsSection } from "../projects/ProjectActionsSection";
import {
  ProjectActionRunDialog,
  type ProjectActionTarget,
} from "../projects/ProjectActionRunDialog";
import { useServerCodeProjects } from "../projects/serverProjectEntries";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type {
  ServerProject,
  ServerProjectsCommand,
  ServerProjectsView,
} from "@octant/contracts/server-projects";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { getInjectedHostBridge } from "../shell/hostBridge";
import { THREAD_SCOPE_LABELS } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { HarnessOffer } from "./harness/HarnessOffer";
import type { OctantHarnessControl } from "./harness/harnessPage";
import {
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
  SettingsState,
  afterSettingsReveal,
} from "./primitives";
import { ShieldServers, type ShieldServersParts } from "./ShieldServersSettings";
import { ServerNumbersContext, useServerPicker } from "./useServerPicker";

export interface ServerProjectsSettingsProps {
  /** Absent off this computer: the catalog is host authority. */
  readonly client:
    | Pick<
        ServerProjectsClient,
        | "read"
        | "command"
        | "previewRead"
        | "previewCommand"
        | "forwardRead"
        | "forwardCommand"
        | "cloudMachinesRead"
        | "cloudMachinesCommand"
      >
    | undefined;
  readonly servers: Pick<ShieldServersClient, "read"> | undefined;
  /** Octant Harness's switch, which the form offers while the harness is off. */
  readonly harness?: OctantHarnessControl | undefined;
  readonly cloudMachineProvisioningEnabled?: boolean | undefined;
  /** Bumped when the registry above changes, so the server choices are read again. */
  readonly registryRevision?: number;
  readonly focusedSetting?: string | undefined;
  readonly terminalClient?: ProjectTerminalClient;
  readonly actionStoragePrefix?: string;
  readonly checkoutProjectId?: ProjectId | undefined;
  readonly folderProjectId?: ProjectId | undefined;
  /**
   * Work's Strict default, which a server folder Project follows. Under Strict
   * its shell waits for Developer tools; outside it the shell is offered
   * whatever the switch says, as the host decides.
   */
  readonly workStrict?: boolean;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  /** Opens a host-relayed server Project preview through the desktop forwarder. */
  readonly onOpenRelayedPreview?: ServerProjectRelayedPreviewOpener;
}

export const SERVER_PROJECTS_INTRO =
  "A Project whose files and commands are on one of your servers. Octant connects with your own SSH agent and never falls back to this computer.";

/**
 * Settings › Computers & devices: the checkout and folder Projects bound to a folder on one of
 * the registered servers. The host checks the folder over SSH before it binds
 * anything, and its refusal is shown beside the form as it arrived.
 */
export function ServerProjectsSettings(props: ServerProjectsSettingsProps) {
  const display = useSettingsDisplay();
  const { client, servers: serversClient } = props;
  const { refresh: refreshServerProjectsContext } = useServerCodeProjects();
  const fieldId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ServerProjectsView | undefined>(undefined);
  const [servers, setServers] = useState<ReadonlyArray<ShieldServer>>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [actionProblem, setActionProblem] = useState<string | undefined>(undefined);
  const [actionsChanged, setActionsChanged] = useState(false);
  const [name, setName] = useState("");
  const [serverId, setServerId] = useState("");
  const [folder, setFolder] = useState("");
  const [mode, setMode] = useState<FolderBoundRoute>(THREAD_ROUTE.checkout);
  const [editingActions, setEditingActions] = useState<string>();
  const [actionTarget, setActionTarget] = useState<ProjectActionTarget>();
  const [cloudRevision, setCloudRevision] = useState(0);
  const [resumeProblem, setResumeProblem] = useState<
    { readonly projectId: string; readonly message: string } | undefined
  >(undefined);
  const cloudClient = useMemo<CloudMachinesClient | undefined>(() => {
    const read = client?.cloudMachinesRead;
    const command = client?.cloudMachinesCommand;
    return read === undefined || command === undefined
      ? undefined
      : { cloudMachinesRead: read, cloudMachinesCommand: command };
  }, [client]);

  const registryRevision = props.registryRevision ?? 0;
  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const [projects, registry] = await Promise.all([client.read(), serversClient?.read()]);
      setView(projects);
      setEditingActions((current) =>
        projects.projects.some((project) => String(project.id) === current) ? current : undefined,
      );
      setServers(registry?.servers ?? []);
      setLoadFailed(false);
      setProblem(undefined);
      setActionProblem(undefined);
      setActionsChanged(false);
    } catch {
      setLoadFailed(true);
      setProblem("Server Projects could not be read from this computer.");
    }
  }, [client, serversClient]);

  // A changed registry above is read again, so a server added there can be chosen here.
  useEffect(() => {
    void load();
  }, [load, registryRevision]);

  const loaded = view !== undefined;
  useEffect(() => {
    if (!loaded || props.focusedSetting !== "server-projects") return;
    const panel = root.current;
    if (panel === null) return;
    const land = () => {
      const target = panel.querySelector<HTMLInputElement>("form input");
      (target ?? panel).focus();
      panel.scrollIntoView?.({ block: "center" });
    };
    // The bind form sits in a closed fold row; opening it shows the form at once.
    for (const fold of panel.querySelectorAll<HTMLDetailsElement>(
      "details.server-projects__bind",
    )) {
      fold.open = true;
    }
    return afterSettingsReveal(panel, land);
  }, [loaded, props.focusedSetting]);

  async function send(command: ServerProjectsCommand): Promise<boolean> {
    if (client === undefined) return false;
    const actionSave = command.kind === "set-server-project-actions";
    const reportProblem = actionSave ? setActionProblem : setProblem;
    reportProblem(undefined);
    if (!actionSave) setNotice(undefined);
    if (actionSave) setActionsChanged(false);
    setBusy(true);
    try {
      const result = await client.command(command);
      if (result.kind === "server-projects-updated") {
        setView(result.view);
        if (!actionSave) setNotice(result.notice);
        setEditingActions((current) =>
          result.view.projects.some((project) => String(project.id) === current)
            ? current
            : undefined,
        );
        refreshServerProjectsContext();
        return true;
      }
      reportProblem(result.message);
      if (actionSave) setActionsChanged(result.reason === "actions-changed");
      return false;
    } catch {
      reportProblem("The server Project could not be saved.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Resumes a suspended machine from the Project its refusal names. */
  async function resumeMachine(projectId: string, machineId: AggregateId) {
    if (cloudClient === undefined) return;
    setResumeProblem(undefined);
    setBusy(true);
    try {
      const result = await cloudClient.cloudMachinesCommand({
        kind: "resume-cloud-machine",
        machineId,
      });
      if (result.kind === "cloud-machines-refused")
        setResumeProblem({ projectId, message: result.message });
    } catch {
      setResumeProblem({
        projectId,
        message: "The machine could not be resumed from this computer.",
      });
    } finally {
      setBusy(false);
      setCloudRevision((revision) => revision + 1);
      void load();
      refreshServerProjectsContext();
    }
  }

  const picker = useServerPicker(servers);
  if (client === undefined) return null;
  if (view === undefined) {
    return (
      <SettingsState kind={loadFailed ? "error" : "loading"}>
        {loadFailed
          ? "Server Projects could not be read from this computer."
          : "Reading server Projects…"}
      </SettingsState>
    );
  }

  const chosenServer = servers.find((server) => String(server.serverId) === serverId) ?? servers[0];
  const aliasOf = (id: string) =>
    servers.find((server) => String(server.serverId) === id)?.alias ?? "a removed server";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chosenServer === undefined) return;
    void send({
      kind: "bind-server-project",
      name: name.trim(),
      serverId: chosenServer.serverId,
      folder: folder.trim(),
      ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
    }).then((bound) => {
      if (!bound) return;
      setName("");
      setFolder("");
    });
  }

  return (
    <div className="shield-servers" data-setting-id="server-projects" ref={root} tabIndex={-1}>
      {/* One group: what is bound, then binding a folder and the cloud
          machines as fold rows, each closed line saying what it holds. */}
      <SettingsSection description={SERVER_PROJECTS_INTRO} title="Projects on your servers">
        <div className="setgroup">
          <div className="shield-servers__block">
            <div aria-live="polite">
              {notice === undefined ? null : (
                <OctantAlert tone="warning">{display.text(notice)}</OctantAlert>
              )}
            </div>
            {view.projects.length === 0 ? (
              <SettingsEmptyRow>No Project uses a folder on a server yet.</SettingsEmptyRow>
            ) : (
              <ul aria-label="Server Projects" className="shield-servers__list">
                {view.projects.map((project) => (
                  <li className="shield-servers__server" key={String(project.id)}>
                    <span className="shield-servers__name">{display.label(project.name)}</span>
                    <span className="shield-servers__login">
                      {THREAD_SCOPE_LABELS[project.mode ?? THREAD_ROUTE.checkout]} ·{" "}
                      {picker.serverName(project.serverId, aliasOf(String(project.serverId)))}:
                      {display.text(project.folder)}
                    </span>
                    {project.cloudMachine?.state === "suspended" ? (
                      <div className="basis-full min-w-0">
                        <OctantAlert tone="warning">{CLOUD_MACHINE_SUSPENDED_NOTICE}</OctantAlert>
                        {cloudClient === undefined ? null : (
                          <OctantButton
                            aria-label={`Resume the machine for ${display.label(project.name)}`}
                            disabled={busy}
                            onClick={() => {
                              const machine = project.cloudMachine;
                              if (machine !== undefined)
                                void resumeMachine(String(project.id), machine.machineId);
                            }}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            Resume machine
                          </OctantButton>
                        )}
                        {resumeProblem?.projectId === String(project.id) ? (
                          <OctantAlert tone="danger">
                            {display.text(resumeProblem.message)}
                          </OctantAlert>
                        ) : null}
                      </div>
                    ) : null}
                    <span className="shield-servers__row-actions">
                      {project.mode === THREAD_ROUTE.folder &&
                      project.developerTools?.enabled !== true ? null : (
                        <OctantButton
                          aria-expanded={editingActions === String(project.id)}
                          onClick={() =>
                            setEditingActions((current) =>
                              current === String(project.id) ? undefined : String(project.id),
                            )
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Actions
                        </OctantButton>
                      )}
                      <OctantButton
                        aria-label={`Remove ${display.label(project.name)}`}
                        disabled={busy}
                        onClick={() =>
                          void send({ kind: "remove-server-project", projectId: project.id })
                        }
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Remove
                      </OctantButton>
                    </span>
                    {project.mode === THREAD_ROUTE.folder ? (
                      <div className="basis-full min-w-0">
                        <div className="project-overview-inspector__row">
                          <div>
                            <h3>Developer tools</h3>
                            <p id={`${fieldId}-${project.id}-actions`}>
                              Show saved actions, and under Strict your Project terminal. Threads
                              keep their existing access.
                            </p>
                          </div>
                          <OctantSwitch
                            label={`Show developer tools for ${display.label(project.name)}`}
                            describedBy={`${fieldId}-${project.id}-actions`}
                            checked={project.developerTools?.enabled === true}
                            disabled={busy}
                            onCheckedChange={(enabled) =>
                              void send({
                                kind: "set-server-work-developer-tools",
                                projectId: project.id,
                                enabled,
                              })
                            }
                          />
                        </div>
                      </div>
                    ) : null}
                    {project.mode === THREAD_ROUTE.folder &&
                    (project.developerTools?.enabled === true || props.workStrict !== true) &&
                    String(props.folderProjectId) === String(project.id) &&
                    props.terminalClient !== undefined ? (
                      <ServerWorkProjectTerminal
                        key={String(project.id)}
                        client={props.terminalClient}
                        projectId={project.id}
                        login={`${servers.find((server) => String(server.serverId) === String(project.serverId))?.user ?? "unavailable"}@${aliasOf(String(project.serverId))}`}
                        folder={project.folder}
                      />
                    ) : null}
                    {(project.mode === THREAD_ROUTE.folder &&
                      project.developerTools?.enabled !== true) ||
                    props.terminalClient === undefined ? null : (
                      <span className="shield-servers__row-actions min-w-0 max-w-full flex-wrap">
                        {String(
                          project.mode === THREAD_ROUTE.folder
                            ? props.folderProjectId
                            : props.checkoutProjectId,
                        ) !== String(project.id) ? (
                          <>
                            <span>Open this Project to run actions and read suggestions.</span>
                            {props.onOpenServerProject === undefined ? null : (
                              <OctantButton
                                size="sm"
                                type="button"
                                variant="ghost"
                                onClick={() => props.onOpenServerProject?.(project)}
                              >
                                Open {display.label(project.name)}
                              </OctantButton>
                            )}
                          </>
                        ) : (
                          (project.actions ?? []).map((action) => (
                            <OctantButton
                              key={String(action.id)}
                              size="sm"
                              type="button"
                              variant="ghost"
                              onClick={() =>
                                setActionTarget({ projectId: project.id, actionId: action.id })
                              }
                            >
                              Run {display.text(action.name)}
                            </OctantButton>
                          ))
                        )}
                      </span>
                    )}
                    {(project.mode === THREAD_ROUTE.folder &&
                      project.developerTools?.enabled !== true) ||
                    editingActions !== String(project.id) ? null : (
                      <div className="basis-full min-w-0">
                        <ProjectActionsSection
                          key={`${project.id}:${project.actionsVersion ?? 0}`}
                          project={project}
                          {...(props.terminalClient === undefined ||
                          String(
                            project.mode === THREAD_ROUTE.folder
                              ? props.folderProjectId
                              : props.checkoutProjectId,
                          ) !== String(project.id)
                            ? {}
                            : { client: props.terminalClient })}
                          disabled={busy}
                          onChange={(actions) =>
                            send({
                              kind: "set-server-project-actions",
                              projectId: project.id,
                              expectedVersion: Schema.decodeUnknownSync(AggregateVersion)(
                                project.actionsVersion ?? 0,
                              ),
                              actions,
                            })
                          }
                        />
                        {actionProblem === undefined ? null : (
                          <OctantAlert tone="danger">{display.text(actionProblem)}</OctantAlert>
                        )}
                        {actionsChanged ? (
                          <>
                            <p className="project-provider-policy__hint">
                              Reloading replaces this action draft with the current saved list.
                            </p>
                            <OctantButton
                              size="sm"
                              type="button"
                              variant="ghost"
                              onClick={() => void load()}
                            >
                              Reload current actions
                            </OctantButton>
                          </>
                        ) : null}
                      </div>
                    )}
                    <ServerProjectPreviewTunnel
                      client={client}
                      project={project}
                      {...(props.onOpenRelayedPreview === undefined
                        ? {}
                        : { onOpenRelayedPreview: props.onOpenRelayedPreview })}
                    />
                    <ServerProjectPortForward client={client} project={project} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          {cloudClient === undefined ? null : (
            <CloudMachinesSettings
              client={cloudClient}
              provisioningEnabled={props.cloudMachineProvisioningEnabled === true}
              onChanged={() => {
                void load();
                refreshServerProjectsContext();
              }}
              revision={cloudRevision}
            />
          )}
          <SettingsFold
            className="server-projects__bind"
            state={chosenServer === undefined ? "Add a server first" : undefined}
            title="Use a folder on a server as a Project"
          >
            <p className="shield-servers__note">
              Octant checks that the folder is there before the Project uses it.
            </p>
            {chosenServer === undefined ? (
              <SettingsEmptyRow>Add a server under Your servers first.</SettingsEmptyRow>
            ) : (
              <form
                aria-label="Use a folder on a server as a Project"
                className="shield-servers__form"
                noValidate
                onSubmit={submit}
              >
                <div className="host-settings__field">
                  <label htmlFor={`${fieldId}-name`}>Project name</label>
                  <OctantInput
                    autoComplete="off"
                    id={`${fieldId}-name`}
                    placeholder="Website"
                    type="text"
                    {...display.field(name, setName)}
                  />
                </div>
                <div className="host-settings__field">
                  <label htmlFor={`${fieldId}-mode`}>Project kind</label>
                  <OctantSelectField
                    aria-label="Project kind"
                    id={`${fieldId}-mode`}
                    onValueChange={(next) =>
                      setMode(
                        next === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
                      )
                    }
                    options={[
                      {
                        id: THREAD_ROUTE.checkout,
                        label: THREAD_SCOPE_LABELS[THREAD_ROUTE.checkout],
                      },
                      { id: THREAD_ROUTE.folder, label: THREAD_SCOPE_LABELS[THREAD_ROUTE.folder] },
                    ]}
                    value={mode}
                  />
                </div>
                <HarnessOffer
                  harness={props.harness}
                  need={
                    mode === THREAD_ROUTE.folder
                      ? "Off. This Project's threads run on it and need it on."
                      : "Off. Without it, this Project's threads need an agent that runs on the server itself."
                  }
                />
                <div className="host-settings__field">
                  <label htmlFor={`${fieldId}-server`}>Server</label>
                  <OctantSelectField
                    aria-label="Server"
                    id={`${fieldId}-server`}
                    onValueChange={(next) => {
                      const choice = picker.serverForOption(next);
                      if (choice) setServerId(choice.serverId);
                    }}
                    options={picker.options}
                    value={picker.optionId(chosenServer.serverId)}
                  />
                </div>
                <div className="host-settings__field">
                  <label htmlFor={`${fieldId}-folder`}>Folder on the server</label>
                  <OctantInput
                    autoCapitalize="off"
                    autoComplete="off"
                    id={`${fieldId}-folder`}
                    placeholder="/srv/website"
                    spellCheck={false}
                    type="text"
                    {...display.field(folder, setFolder)}
                  />
                </div>
                <div aria-live="polite">
                  {problem === undefined ? null : (
                    <OctantAlert className="shield-servers__problem" tone="danger">
                      {display.text(problem)}
                    </OctantAlert>
                  )}
                </div>
                <div className="shield-servers__actions">
                  <OctantButton
                    disabled={busy || name.trim() === "" || !folder.trim().startsWith("/")}
                    size="sm"
                    type="submit"
                    variant="secondary"
                  >
                    {busy ? "Checking the folder…" : "Bind folder"}
                  </OctantButton>
                </div>
              </form>
            )}
          </SettingsFold>
        </div>
      </SettingsSection>
      <OctantDialogPresence>
        {actionTarget === undefined || props.terminalClient === undefined ? null : (
          <ProjectActionRunDialog
            key={`${actionTarget.projectId}:${actionTarget.actionId}`}
            client={props.terminalClient}
            target={actionTarget}
            open={true}
            storageKey={`${props.actionStoragePrefix ?? "octant.server-action-run"}:${actionTarget.projectId}:${actionTarget.actionId}`}
            onClose={() => setActionTarget(undefined)}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}

/** The registry's pieces, and the Projects on those servers as a section. */
export interface ServerAccessParts extends ShieldServersParts {
  readonly projects: ReactNode;
}

/**
 * The servers and the Projects on them, for Settings › Computers & devices to
 * lay out. The Projects read the registry again whenever it changes here.
 */
export function ServerAccess(props: {
  readonly children: (parts: ServerAccessParts) => ReactNode;
  readonly harness?: OctantHarnessControl | undefined;
  readonly cloudMachineProvisioningEnabled?: boolean | undefined;
  readonly terminalClient?: ProjectTerminalClient;
  readonly actionStoragePrefix?: string;
  readonly checkoutProjectId?: ProjectId | undefined;
  readonly folderProjectId?: ProjectId | undefined;
  readonly workStrict?: boolean;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  readonly onOpenRelayedPreview?: ServerProjectRelayedPreviewOpener;
  readonly servers: ShieldServersClient | undefined;
  readonly projects: ServerProjectsSettingsProps["client"];
  readonly focusedSetting?: string | undefined;
  /** Project names by id, for the registry's Project picker. */
  readonly projectNames: ReadonlyMap<string, string>;
  /** Opens the guide to putting a computer on Tailscale or a private network. */
  readonly onOpenPrivateNetworkGuide?: (() => void) | undefined;
}) {
  const { servers } = props;
  const [registryRevision, setRegistryRevision] = useState(0);
  const watched = useMemo<ShieldServersClient | undefined>(
    () =>
      servers === undefined
        ? undefined
        : {
            read: (projectId, signal) => servers.read(projectId, signal),
            command: async (command, signal) => {
              const result = await servers.command(command, signal);
              if (result.kind === "shield-servers-updated") setRegistryRevision((n) => n + 1);
              return result;
            },
            memberInstall: (command, signal) => servers.memberInstall(command, signal),
          },
    [servers],
  );
  const projects = (
    <ServerProjectsSettings
      cloudMachineProvisioningEnabled={props.cloudMachineProvisioningEnabled}
      checkoutProjectId={props.checkoutProjectId}
      folderProjectId={props.folderProjectId}
      {...(props.workStrict === undefined ? {} : { workStrict: props.workStrict })}
      {...(props.onOpenServerProject === undefined
        ? {}
        : { onOpenServerProject: props.onOpenServerProject })}
      {...(props.onOpenRelayedPreview === undefined
        ? {}
        : { onOpenRelayedPreview: props.onOpenRelayedPreview })}
      {...(props.terminalClient === undefined ? {} : { terminalClient: props.terminalClient })}
      {...(props.actionStoragePrefix === undefined
        ? {}
        : { actionStoragePrefix: props.actionStoragePrefix })}
      client={props.projects}
      focusedSetting={props.focusedSetting}
      harness={props.harness}
      registryRevision={registryRevision}
      servers={servers}
    />
  );
  return (
    <ShieldServers
      client={watched}
      sshBrowser={getInjectedHostBridge()}
      focusedSetting={props.focusedSetting}
      onOpenPrivateNetworkGuide={props.onOpenPrivateNetworkGuide}
      projectNames={props.projectNames}
    >
      {(parts) => (
        <ServerNumbersContext value={parts.serverNumbers}>
          {props.children({ ...parts, projects })}
        </ServerNumbersContext>
      )}
    </ShieldServers>
  );
}

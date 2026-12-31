import { useDisplayNumbers, useSettingsDisplay } from "../privacy/displayMask";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { AggregateId } from "@octant/contracts/events";
import type {
  DiscoveredSshHost,
  ShieldServer,
  ShieldServerFields,
  ShieldServerProfile,
  ShieldServerSignIn,
  ShieldServersCommand,
  ShieldServersView,
} from "@octant/contracts/shield-servers";
import {
  Fragment,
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
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { MEMBER_INSTALL_ACTION, MemberInstallSheet } from "./MemberInstallSheet";
import type { SshSessionBrowser } from "./SshHostSessionBrowser";
import { SshHostSessionSheet } from "./SshHostSessionSheet";
import {
  MEMBER_REMOVAL_ACTION,
  MEMBER_UPDATE_ACTION,
  MemberRemovalSheet,
  MemberUpdateSheet,
} from "./MemberUpkeepSheets";
import {
  SettingRow,
  SettingsCompactRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
  SettingsState,
  revealSettingsAncestors,
  revealSettingsWithin,
} from "./primitives";

export interface ShieldServersSettingsProps {
  /** Only the local desktop can open an isolated SSH browser. */
  readonly sshBrowser?: SshSessionBrowser | undefined;
  /** Absent off this computer: the registry is host authority. */
  readonly client:
    | (Pick<ShieldServersClient, "read" | "command"> &
        Partial<Pick<ShieldServersClient, "memberInstall">>)
    | undefined;
  readonly focusedSetting?: string | undefined;
  /** Project names by id, for the picker; the host's own ids. */
  readonly projectNames: ReadonlyMap<string, string>;
  /** Opens the guide to putting a computer on Tailscale or a private network. */
  readonly onOpenPrivateNetworkGuide?: (() => void) | undefined;
}

export const SHIELD_SERVERS_INTRO =
  "Agents sign in with your SSH agent, the program that holds your unlocked keys, or with a key Octant makes for one server. Your key files are never read.";
export const SHIELD_SSH_AGENT_MISSING_NOTE =
  "No SSH agent is running for Octant, so SSH commands cannot sign in.";
/** The profile fold's closed line: what every profile shares. */
export const SHIELD_SERVERS_ALWAYS_ASK_STATE = "Destructive actions always ask";
export const SHIELD_SERVERS_ALWAYS_ASK_NOTE =
  "Lock-out and destructive actions (firewall changes, removing users or keys, disk changes, deleting data, reboots) always ask you.";

export const SHIELD_PROJECT_SERVERS_NOTE =
  "A Project's own list replaces the account list for that Project's threads.";

const PROFILE_LABELS: Readonly<Record<ShieldServerProfile, string>> = {
  "read-only": "Read-only",
  operate: "Operate",
  admin: "Admin",
};

const PROFILE_EXPLANATIONS: Readonly<Record<ShieldServerProfile, string>> = {
  "read-only": "status, logs, disk, processes and service status.",
  operate: "also restarts services, updates packages and runs the deploys you describe.",
  admin: "also edits configuration.",
};

const PROFILE_ORDER: ReadonlyArray<ShieldServerProfile> = ["read-only", "operate", "admin"];

const SIGN_IN_OPTIONS: ReadonlyArray<{ readonly id: ShieldServerSignIn; readonly label: string }> =
  [
    { id: "ssh-agent", label: "Your SSH agent" },
    { id: "octant-key", label: "A key Octant keeps" },
  ];

/** What the row shows once the host answers "Show key". */
type KeyShown =
  | { readonly kind: "key"; readonly publicKey: string }
  | { readonly kind: "problem"; readonly message: string };

const PROFILE_OPTIONS = PROFILE_ORDER.map((id) => ({ id, label: PROFILE_LABELS[id] }));

function profileAllowsDeploys(profile: ShieldServerProfile): boolean {
  return profile !== "read-only";
}

function deployLines(text: string): ReadonlyArray<string> {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function fieldsOf(server: ShieldServer): ShieldServerFields {
  return {
    alias: server.alias,
    user: server.user,
    profile: server.profile,
    deployCommands: server.deployCommands,
    ...(server.runbookPath === undefined ? {} : { runbookPath: server.runbookPath }),
    ...(server.signIn === undefined ? {} : { signIn: server.signIn }),
  };
}

interface ServerFormProps {
  readonly editing: ShieldServer | undefined;
  readonly editingName: string | undefined;
  readonly prefill?: DiscoveredSshHost | undefined;
  /** Names the form when two lists can be on screen: the Project's name. */
  readonly forProject?: string | undefined;
  readonly busy: boolean;
  readonly problem: string | undefined;
  readonly onSubmit: (fields: ShieldServerFields) => void;
  readonly onCancel: () => void;
}

function ServerForm(props: ServerFormProps) {
  const display = useSettingsDisplay();
  const { editing, prefill } = props;
  const fieldId = useId();
  const [alias, setAlias] = useState(editing?.alias ?? prefill?.alias ?? "");
  const [user, setUser] = useState(editing?.user ?? prefill?.user ?? "");
  const [profile, setProfile] = useState<ShieldServerProfile>(editing?.profile ?? "read-only");
  const [deploys, setDeploys] = useState((editing?.deployCommands ?? []).join("\n"));
  const [runbook, setRunbook] = useState(editing?.runbookPath ?? "");
  const [signIn, setSignIn] = useState<ShieldServerSignIn>(editing?.signIn ?? "ssh-agent");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const runbookPath = runbook.trim();
    props.onSubmit({
      alias: alias.trim(),
      user: user.trim(),
      profile,
      deployCommands: profileAllowsDeploys(profile) ? deployLines(deploys) : [],
      ...(runbookPath === "" ? {} : { runbookPath }),
      ...(signIn === "octant-key" ? { signIn } : {}),
    });
  }

  return (
    <form
      aria-label={
        editing === undefined
          ? props.forProject === undefined
            ? "Add a server"
            : `Add a server to ${props.forProject}`
          : props.forProject === undefined
            ? `Change ${props.editingName}`
            : `Change ${props.editingName} for ${props.forProject}`
      }
      className="shield-servers__form"
      noValidate
      onSubmit={submit}
    >
      <div className="host-settings__field">
        <label htmlFor={`${fieldId}-alias`}>Host alias</label>
        <OctantInput
          autoCapitalize="off"
          autoComplete="off"
          id={`${fieldId}-alias`}
          placeholder="web-1"
          spellCheck={false}
          type="text"
          {...display.field(alias, setAlias, "host")}
        />
      </div>
      <div className="host-settings__field">
        <label htmlFor={`${fieldId}-user`}>Login user</label>
        <OctantInput
          autoCapitalize="off"
          autoComplete="off"
          id={`${fieldId}-user`}
          placeholder="deploy"
          spellCheck={false}
          type="text"
          {...display.field(user, setUser, "account")}
        />
      </div>
      <div className="host-settings__field">
        <label htmlFor={`${fieldId}-profile`}>Profile</label>
        <OctantSelectField
          id={`${fieldId}-profile`}
          aria-label="Profile"
          onValueChange={(next) => {
            const chosen = PROFILE_OPTIONS.find((option) => option.id === next);
            if (chosen !== undefined) setProfile(chosen.id);
          }}
          options={PROFILE_OPTIONS}
          value={profile}
        />
      </div>
      <div className="host-settings__field">
        <label htmlFor={`${fieldId}-sign-in`}>Sign in with</label>
        <OctantSelectField
          id={`${fieldId}-sign-in`}
          aria-label="Sign in with"
          onValueChange={(next) => {
            const chosen = SIGN_IN_OPTIONS.find((option) => option.id === next);
            if (chosen !== undefined) setSignIn(chosen.id);
          }}
          options={SIGN_IN_OPTIONS}
          value={signIn}
        />
      </div>
      {profileAllowsDeploys(profile) ? (
        <div className="host-settings__field">
          <label htmlFor={`${fieldId}-deploys`}>Deploy commands (one per line)</label>
          <OctantTextarea
            autoCapitalize="off"
            id={`${fieldId}-deploys`}
            placeholder="cd /srv/app && ./deploy.sh"
            rows={3}
            spellCheck={false}
            {...display.field(deploys, setDeploys, "secret")}
          />
        </div>
      ) : null}
      <div className="host-settings__field">
        <label htmlFor={`${fieldId}-runbook`}>Runbook notes file (optional)</label>
        <OctantInput
          autoCapitalize="off"
          autoComplete="off"
          id={`${fieldId}-runbook`}
          placeholder="/Users/you/notes/web-1.md"
          spellCheck={false}
          type="text"
          {...display.field(runbook, setRunbook, "host")}
        />
      </div>
      <div aria-live="polite">
        {props.problem === undefined ? null : (
          <OctantAlert className="shield-servers__problem" tone="danger">
            {display.text(props.problem)}
          </OctantAlert>
        )}
      </div>
      {/* The answers end the form at the fields' edge, the acting one last. */}
      <div className="shield-servers__actions">
        {editing === undefined && prefill === undefined ? null : (
          <OctantButton
            disabled={props.busy}
            onClick={props.onCancel}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </OctantButton>
        )}
        <OctantButton disabled={props.busy} size="sm" type="submit" variant="secondary">
          {editing === undefined ? "Add server" : "Save changes"}
        </OctantButton>
      </div>
    </form>
  );
}

interface ServerEditorProps {
  readonly servers: ReadonlyArray<ShieldServer>;
  readonly serverNumbers: ReadonlyMap<string, number> | undefined;
  readonly discoveredHosts?: ReadonlyArray<DiscoveredSshHost> | undefined;
  readonly busy: boolean;
  readonly problem: string | undefined;
  /** The Project whose list this is; absent for the account list. */
  readonly forProject?: string | undefined;
  readonly onClearProblem: () => void;
  readonly onAdd: (fields: ShieldServerFields) => Promise<boolean>;
  readonly onChange: (server: ShieldServer, fields: ShieldServerFields) => Promise<boolean>;
  readonly onRemove: (server: ShieldServer) => Promise<boolean>;
  readonly onShowKey: (server: ShieldServer) => Promise<KeyShown>;
  /** Opens Make this an Octant computer for a server; the account list offers it. */
  readonly onMakeComputer?: ((server: ShieldServer) => void) | undefined;
  readonly onConnectSsh?: ((server: ShieldServer) => void) | undefined;
  /** The Octant version of a server this computer made an Octant computer, by server id. */
  readonly memberVersions?: ReadonlyMap<string, string> | undefined;
  /** Opens Update or Remove Octant for such a server. */
  readonly onUpdateComputer?: ((server: ShieldServer) => void) | undefined;
  readonly onRemoveOctant?: ((server: ShieldServer) => void) | undefined;
  /** The two halves of the list, for where each of them stands. */
  readonly children: (parts: ServerEditorParts) => ReactNode;
}

interface ServerEditorParts {
  /**
   * A row for each server, with its change form under it while one is being
   * changed. `kind` leads each row in a list that holds more than servers.
   */
  readonly rows: (kind?: string) => ReactNode;
  /** Servers found in the SSH config, and the form that adds one. */
  readonly add: ReactNode;
}

const ADDING = "adding";
const FOUND = "found";

function maskedServerLabel(numbers: ReadonlyMap<string, number> | undefined, id: string) {
  return numbers === undefined ? undefined : `Server ${numbers.get(id) ?? "••••"}`;
}

/**
 * One list of servers with the add, change and remove controls over it. The
 * account list and a Project's own list share it; each edit is handed to the
 * owner, which decides what whole command to send.
 */
function ServerEditor(props: ServerEditorProps) {
  const { servers, forProject, serverNumbers } = props;
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [prefill, setPrefill] = useState<DiscoveredSshHost | undefined>(undefined);
  /** Bumped after a successful add so the form remounts empty. */
  const [formKey, setFormKey] = useState(0);
  const discoveredHosts = props.discoveredHosts ?? [];
  const display = useSettingsDisplay();
  const nameOf = (server: ShieldServer) =>
    maskedServerLabel(serverNumbers, server.serverId) ?? server.alias;
  const rowId = (server: ShieldServer) =>
    serverNumbers === undefined ? server.serverId : serverNumbers.get(server.serverId);
  const suffix = forProject === undefined ? "" : ` for ${forProject}`;
  const [shownKeys, setShownKeys] = useState<ReadonlyMap<string, KeyShown>>(new Map());
  const [copiedId, setCopiedId] = useState<string | undefined>(undefined);
  /** Where the last change was asked for, so a refusal stands there: a server's id, or adding. */
  const [askedAt, setAskedAt] = useState<string>(ADDING);
  const problemAt = (place: string) => (askedAt === place ? props.problem : undefined);
  const memberVersion = (server: ShieldServer) =>
    props.memberVersions?.get(String(server.serverId));

  const form = (server: ShieldServer | undefined) => (
    <ServerForm
      busy={props.busy}
      editing={server}
      editingName={server === undefined ? undefined : nameOf(server)}
      forProject={forProject}
      key={
        server === undefined
          ? `add:${prefill?.alias ?? ""}:${String(formKey)}`
          : String(server.serverId)
      }
      onCancel={() => {
        props.onClearProblem();
        setEditingId(undefined);
        setPrefill(undefined);
      }}
      onSubmit={(fields) => {
        setAskedAt(server === undefined ? ADDING : String(server.serverId));
        const saved = server === undefined ? props.onAdd(fields) : props.onChange(server, fields);
        void saved.then((ok) => {
          if (!ok) return;
          if (server !== undefined) {
            setEditingId(undefined);
            return;
          }
          setPrefill(undefined);
          setFormKey((key) => key + 1);
        });
      }}
      prefill={server === undefined ? prefill : undefined}
      problem={problemAt(server === undefined ? ADDING : String(server.serverId))}
    />
  );

  /** What a server's row opened: its key, its change form or why it was refused. */
  const under = (server: ShieldServer) => {
    const id = String(server.serverId);
    const key = server.signIn === "octant-key" ? shownKeys.get(id) : undefined;
    const changing = editingId === id;
    const refused = changing ? undefined : problemAt(id);
    if (key === undefined && !changing && refused === undefined) return null;
    return (
      <div className="shield-servers__block">
        <ServerKey
          name={nameOf(server)}
          copied={copiedId === id}
          onCopied={() => setCopiedId(id)}
          server={server}
          shown={key}
        />
        {changing ? form(server) : null}
        {refused === undefined ? null : (
          <OctantAlert tone="danger">{display.text(refused)}</OctantAlert>
        )}
      </div>
    );
  };

  return props.children({
    rows: (kind) =>
      servers.map((server) => (
        <Fragment key={String(server.serverId)}>
          <SettingRow
            description={[
              ...(kind === undefined ? [] : [kind]),
              `${display.text(server.user, "account")}@${nameOf(server)}`,
              PROFILE_LABELS[server.profile],
              // What the server may be asked to do reads on the closed row.
              ...(server.deployCommands.length === 0
                ? []
                : [
                    server.deployCommands.length === 1
                      ? "1 deploy command"
                      : `${server.deployCommands.length} deploy commands`,
                  ]),
              ...(server.signIn === "octant-key" ? ["Key Octant keeps"] : []),
              ...(memberVersion(server) === undefined
                ? []
                : [display.text(`Octant computer, version ${memberVersion(server)}`)]),
            ].join(" · ")}
            label={nameOf(server)}
            more={
              server.runbookPath === undefined ? undefined : (
                <>
                  Runbook notes:{" "}
                  <span className="shield-servers__runbook">
                    {display.text(server.runbookPath, "host")}
                  </span>
                </>
              )
            }
            scope="host"
            settingId={
              forProject === undefined
                ? `shield-server-${rowId(server)}`
                : `shield-server-project-${rowId(server)}`
            }
          >
            <div className="host-settings__controls">
              {props.onConnectSsh === undefined ? null : (
                <OctantButton
                  aria-label={`Connect over SSH: ${nameOf(server)}`}
                  disabled={props.busy}
                  onClick={() => props.onConnectSsh?.(server)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Connect over SSH
                </OctantButton>
              )}
              {memberVersion(server) === undefined ? null : (
                <>
                  {props.onUpdateComputer === undefined ? null : (
                    <OctantButton
                      aria-label={`${MEMBER_UPDATE_ACTION} Octant on ${nameOf(server)}`}
                      disabled={props.busy}
                      onClick={() => props.onUpdateComputer?.(server)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {MEMBER_UPDATE_ACTION}
                    </OctantButton>
                  )}
                  {props.onRemoveOctant === undefined ? null : (
                    <OctantButton
                      aria-label={`${MEMBER_REMOVAL_ACTION} from ${nameOf(server)}`}
                      disabled={props.busy}
                      onClick={() => props.onRemoveOctant?.(server)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {MEMBER_REMOVAL_ACTION}
                    </OctantButton>
                  )}
                </>
              )}
              {props.onMakeComputer === undefined || memberVersion(server) !== undefined ? null : (
                <OctantButton
                  aria-label={`${MEMBER_INSTALL_ACTION}: ${nameOf(server)}`}
                  disabled={props.busy}
                  onClick={() => props.onMakeComputer?.(server)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {MEMBER_INSTALL_ACTION}
                </OctantButton>
              )}
              {server.signIn === "octant-key" ? (
                <OctantButton
                  aria-label={`Show the key for ${nameOf(server)}${suffix}`}
                  disabled={props.busy}
                  onClick={() => {
                    const id = String(server.serverId);
                    void props.onShowKey(server).then((shown) => {
                      setShownKeys((current) => new Map(current).set(id, shown));
                    });
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Show key
                </OctantButton>
              ) : null}
              <OctantButton
                aria-label={`Change ${nameOf(server)}${suffix}`}
                disabled={props.busy}
                onClick={() => {
                  props.onClearProblem();
                  setEditingId(String(server.serverId));
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Change
              </OctantButton>
              <OctantButton
                aria-label={`Remove ${nameOf(server)}${suffix}`}
                disabled={props.busy}
                onClick={() => {
                  setAskedAt(String(server.serverId));
                  void props.onRemove(server).then((removed) => {
                    if (removed && editingId === String(server.serverId)) {
                      setEditingId(undefined);
                    }
                  });
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                Remove
              </OctantButton>
            </div>
          </SettingRow>
          {under(server)}
        </Fragment>
      )),
    add: (
      <>
        {discoveredHosts.length === 0 ? null : (
          <div className="shield-servers__block">
            <p className="shield-servers__heading">From your SSH config</p>
            <p className="shield-servers__note">
              Add servers from <code>~/.ssh/config</code> to choose their profile and let agents
              connect directly.
            </p>
            <ul aria-label="Servers from your SSH config" className="shield-servers__list">
              {discoveredHosts.map((entry) => {
                const name =
                  maskedServerLabel(serverNumbers, `found:${entry.alias}`) ?? entry.alias;
                const summary = [
                  entry.user === undefined
                    ? undefined
                    : `user ${display.text(entry.user, "account")}`,
                  entry.hostName === undefined ? undefined : display.text(entry.hostName, "host"),
                ]
                  .filter((part): part is string => part !== undefined)
                  .join(" · ");
                return (
                  <li className="shield-servers__server" key={entry.alias}>
                    <SettingsCompactRow
                      detail={<span>{summary === "" ? "Alias from ~/.ssh/config" : summary}</span>}
                      label={name}
                      meta={
                        entry.user === undefined
                          ? "Needs login user"
                          : display.text(entry.user, "account")
                      }
                    >
                      {entry.user === undefined ? null : (
                        <OctantButton
                          aria-label={`Add ${name} as Read-only`}
                          disabled={props.busy}
                          onClick={() => {
                            props.onClearProblem();
                            const user = entry.user;
                            if (user === undefined) return;
                            setAskedAt(FOUND);
                            void props.onAdd({
                              alias: entry.alias,
                              user,
                              profile: "read-only",
                              deployCommands: [],
                            });
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Add (Read-only)
                        </OctantButton>
                      )}
                      <OctantButton
                        aria-label={`Customize ${name}`}
                        disabled={props.busy}
                        onClick={() => {
                          props.onClearProblem();
                          setEditingId(undefined);
                          setPrefill(entry);
                        }}
                        size="sm"
                        type="button"
                        variant={entry.user === undefined ? "secondary" : "ghost"}
                      >
                        {entry.user === undefined ? "Add…" : "Customize"}
                      </OctantButton>
                    </SettingsCompactRow>
                  </li>
                );
              })}
            </ul>
            {problemAt(FOUND) === undefined ? null : (
              <OctantAlert tone="danger">{display.text(problemAt(FOUND) ?? "")}</OctantAlert>
            )}
          </div>
        )}
        <SettingsFold
          defaultOpen={prefill !== undefined}
          key={prefill === undefined ? "add" : `prefill:${prefill.alias}`}
          title="Add a server"
        >
          <p className="shield-servers__note">
            A host alias is the short name your SSH config gives the server. The profile says how
            much agents may do there.
          </p>
          <div data-setting-id={forProject === undefined ? "shield-servers-add" : undefined}>
            {form(undefined)}
          </div>
        </SettingsFold>
      </>
    ),
  });
}

/**
 * The public line of the key Octant keeps for a server, for the person to add
 * to that server's `authorized_keys`. The private key never reaches this page.
 */
function ServerKey(props: {
  readonly name: string;
  readonly server: ShieldServer;
  readonly shown: KeyShown | undefined;
  readonly copied: boolean;
  readonly onCopied: () => void;
}) {
  const display = useSettingsDisplay();
  const { server, shown } = props;
  if (shown === undefined) return null;
  if (shown.kind === "problem") {
    return (
      <OctantAlert className="shield-servers__key" tone="danger">
        {display.enabled ? "The key could not be shown." : shown.message}
      </OctantAlert>
    );
  }
  return (
    <div className="shield-servers__key">
      <p className="shield-servers__note">
        Add this line to <code>~/.ssh/authorized_keys</code> for{" "}
        {display.text(server.user, "account")} on {props.name}.
      </p>
      <code className="shield-servers__public-key">{display.text(shown.publicKey, "secret")}</code>
      <OctantButton
        aria-label={`Copy the key for ${props.name}`}
        onClick={() => {
          void navigator.clipboard?.writeText(shown.publicKey).then(props.onCopied, () => {});
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        {props.copied ? "Copied" : "Copy"}
      </OctantButton>
    </div>
  );
}

type Problem = {
  /** What was being changed, so the refusal stands beside it. */
  readonly scope: "account" | "project" | "ssh-discovery";
  readonly message: string;
};

/** The pieces of the servers a person registers, for the page that lays them out. */
export interface ShieldServersParts {
  /** One numbering for the registry, connection sheets and Project bindings. */
  readonly serverNumbers: ReadonlyMap<string, number> | undefined;
  /** How many are registered; undefined until they were read, or where they cannot be. */
  readonly count: number | undefined;
  /** One row for each registered server. */
  readonly rows: (kind?: string) => ReactNode;
  /** The rows for whether an SSH agent is running, adding a server, and a Project's own list. */
  readonly setup: ReactNode;
  /** What a link to the servers lands on, around the section that holds `setup`. */
  readonly frame: (section: ReactNode) => ReactNode;
  /** What agents may do on them. */
  readonly permissions: ReactNode;
  /** Why there is nothing to show here yet. */
  readonly state: ReactNode;
  /** The sheets that connect over SSH, make a server an Octant computer, update it or take Octant off. */
  readonly sheets: ReactNode;
}

/** Your servers on one page: the list, adding to it, and what agents may do there. */
export function ShieldServersSettings(props: ShieldServersSettingsProps) {
  return (
    <ShieldServers {...props}>
      {({ count, frame, permissions, rows, setup, sheets, state }) =>
        state !== undefined ? (
          <SettingsSection description={SHIELD_SERVERS_INTRO} title="Your servers">
            {state}
          </SettingsSection>
        ) : (
          frame(
            <SettingsSection description={SHIELD_SERVERS_INTRO} title="Your servers">
              <div className="setgroup">
                {count === 0 ? <SettingsEmptyRow>No servers registered.</SettingsEmptyRow> : null}
                {rows()}
                {setup}
                {permissions}
              </div>
              {sheets}
            </SettingsSection>,
          )
        )
      }
    </ShieldServers>
  );
}

/**
 * What agents may do on the registered servers, for Settings › Permissions.
 * Which servers there are is set up on Settings › Computers & devices, where
 * each one's profile is chosen; this page says what a profile means.
 */
export function ServerPermissionsSettings(
  props: Pick<ShieldServersSettingsProps, "client" | "focusedSetting"> & {
    readonly onOpenServers: () => void;
  },
) {
  return (
    <ShieldServers
      client={props.client}
      focusedSetting={props.focusedSetting}
      projectNames={NO_PROJECT_NAMES}
    >
      {({ count, permissions, state }) => (
        <SettingsSection
          description="What agents may do on the servers you register."
          title="Your servers"
        >
          {state ?? (
            <div className="setgroup">
              <SettingRow
                description={
                  count === 0
                    ? "None yet. Agents reach a server only after you add it."
                    : `${count === 1 ? "1 server" : `${String(count)} servers`}, each with the profile you chose for it.`
                }
                label="Registered servers"
                scope="host"
                settingId="servers-set-up"
              >
                <OctantButton
                  onClick={props.onOpenServers}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Open Computers & devices
                </OctantButton>
              </SettingRow>
              {permissions}
            </div>
          )}
        </SettingsSection>
      )}
    </ShieldServers>
  );
}

const NO_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * The servers a person registers with Octant Shield, each with the profile
 * that bounds what a thread may do there without asking, and a Project that
 * keeps a list of its own in their place. Only a local window edits the
 * registry. Refusals appear beside the affected form.
 */
export function ShieldServers(
  props: ShieldServersSettingsProps & {
    readonly children: (parts: ShieldServersParts) => ReactNode;
  },
) {
  const { client } = props;
  const display = useSettingsDisplay();
  const pickerId = useId();
  const root = useRef<HTMLDivElement>(null);
  const requestNumber = useRef(0);
  /**
   * The Project the picker names now. An answer read or saved for another
   * selection is dropped when it arrives, so a slow answer about Project A
   * never lands on Project B.
   */
  const selected = useRef("");
  const [projectId, setProjectId] = useState("");
  const [view, setView] = useState<ShieldServersView | undefined>(undefined);
  /** The selection `view` was read for; Project controls show only when it is the picker's. */
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | undefined>(undefined);
  /** The registered server whose connection, installation or upkeep sheet is open. */
  const [sheet, setSheet] = useState<
    | {
        readonly kind: "ssh" | "adopt" | "install" | "update" | "remove";
        readonly server: ShieldServer;
      }
    | undefined
  >(undefined);
  const memberInstall = client?.memberInstall;
  /** The servers this computer made Octant computers, read again whenever a sheet closes. */
  const [memberVersions, setMemberVersions] = useState<ReadonlyMap<string, string>>(new Map());
  const sheetOpen = sheet !== undefined;
  useEffect(() => {
    if (memberInstall === undefined || sheetOpen) return;
    let current = true;
    memberInstall({ kind: "list-member-computers" }).then(
      (result) => {
        if (!current || result.kind !== "member-computers") return;
        setMemberVersions(
          new Map(
            result.members.map((member) => [String(member.serverId), member.artifactVersion]),
          ),
        );
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
    // Read again when the registry changes too: editing a server's login ends
    // its standing as an Octant computer, and its row must stop offering Update.
  }, [memberInstall, sheetOpen, view]);

  const focused = props.focusedSetting?.startsWith("shield-servers") === true;
  // The panel is drawn only once the registry has been read. A link followed
  // before that found nothing to open, and nothing ran it again afterwards, so
  // the add form stayed folded.
  const loaded = view !== undefined;
  useEffect(() => {
    const panel = root.current;
    if (!focused || !loaded || panel === null) return;
    // The add form is folded under its own disclosure; a link to it opens it.
    const form = panel.querySelector<HTMLElement>('[data-setting-id="shield-servers-add"]');
    const linked = props.focusedSetting === "shield-servers-add" ? (form ?? panel) : panel;
    // Both run: the first opens what holds the panel, the second what it folds.
    const held = revealSettingsAncestors(linked);
    const opened = revealSettingsWithin(panel) || held;
    const land = () => {
      panel.focus();
      panel.scrollIntoView?.({ block: "center" });
    };
    if (!opened) {
      land();
      return;
    }
    const frame = requestAnimationFrame(land);
    return () => cancelAnimationFrame(frame);
  }, [focused, loaded, props.focusedSetting]);

  const load = useCallback(
    async (chosen: string) => {
      if (client === undefined) return;
      const mine = ++requestNumber.current;
      try {
        const next = await client.read(chosen === "" ? undefined : chosen);
        if (mine !== requestNumber.current || chosen !== selected.current) return;
        setView(next);
        setLoadedFor(chosen);
        setLoadFailed(false);
      } catch {
        if (mine === requestNumber.current) setLoadFailed(true);
      }
    },
    [client],
  );

  useEffect(() => {
    void load(projectId);
  }, [load, projectId]);

  const projectNumbers = useDisplayNumbers([...props.projectNames.keys()]);
  const projectOptions = useMemo(
    () => [
      { id: "", label: "No Project chosen", projectId: "" },
      ...[...props.projectNames.entries()]
        .map(([id, name]) => {
          const number = projectNumbers?.get(id);
          return number === undefined
            ? { id, label: name, projectId: id }
            : { id: String(number), label: `Project ${number}`, projectId: id };
        })
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    [props.projectNames, projectNumbers],
  );
  const selectedProject = projectOptions.find((option) => option.projectId === projectId);
  const projectName = selectedProject?.label ?? "this Project";

  async function send(
    command: ShieldServersCommand,
    scope: "account" | "project",
    refusedAt: Problem["scope"] = scope,
  ) {
    if (client === undefined) return false;
    const sentFor = projectId;
    setProblem(undefined);
    setBusy(true);
    try {
      const result = await client.command(command);
      if (result.kind === "shield-servers-refused") {
        if (sentFor === selected.current) setProblem({ scope: refusedAt, message: result.message });
        return false;
      }
      if (result.kind !== "shield-servers-updated") return false;
      // The answer to an account command describes no Project, and the answer
      // to a Project command is about the Project it was sent for, which the
      // person may have left while it was saved. Either way only what it
      // describes is taken.
      if (scope === "account") {
        const { servers, sshAgent, localSshDiscovery, sshAuth, discoveredHosts } = result.view;
        setView((current) =>
          current === undefined
            ? result.view
            : {
                ...current,
                servers,
                sshAgent,
                ...(localSshDiscovery === undefined ? {} : { localSshDiscovery }),
                ...(sshAuth === undefined ? {} : { sshAuth }),
                ...(discoveredHosts === undefined ? {} : { discoveredHosts }),
              },
        );
      } else if (sentFor === selected.current) {
        setView(result.view);
      }
      return true;
    } catch {
      if (sentFor === selected.current) {
        setProblem({ scope: refusedAt, message: "Servers could not be saved." });
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function showKey(server: ShieldServer): Promise<KeyShown> {
    if (client === undefined) return { kind: "problem", message: "Servers are unavailable." };
    try {
      const result = await client.command({ kind: "show-server-key", serverId: server.serverId });
      if (result.kind === "shield-server-key") return { kind: "key", publicKey: result.publicKey };
      if (result.kind === "shield-servers-refused")
        return { kind: "problem", message: result.message };
    } catch {
      // Shown below as the same plain problem.
    }
    return { kind: "problem", message: "The key could not be shown." };
  }

  /** The picker only offers the host's own Project ids. */
  const chosenProject = () => projectId as AggregateId;
  /** Whether what is shown for the Project is the picker's Project, read for it. */
  const showsChosenProject =
    projectId !== "" &&
    loadedFor === projectId &&
    view?.project !== undefined &&
    String(view.project.projectId) === projectId;

  function chooseProject(value: string) {
    const next = projectOptions.find((option) => option.id === value)?.projectId;
    if (next === undefined || next === selected.current) return;
    selected.current = next;
    setProblem(undefined);
    setLoadedFor(undefined);
    setProjectId(next);
  }

  const state =
    client === undefined ? (
      <SettingsState kind="empty">
        Servers are managed on the computer running Octant. Open Octant there to add or change them.
      </SettingsState>
    ) : view === undefined ? (
      <SettingsState kind={loadFailed ? "error" : "loading"}>
        {loadFailed ? "Servers could not be read from this computer." : "Reading servers…"}
      </SettingsState>
    ) : undefined;

  /** Whether an SSH agent can sign in, which every server here depends on. */
  const agentNote =
    view?.sshAuth?.agent === "onepassword" ? (
      <p className="shield-servers__note">
        {view.sshAuth.localKeys
          ? "1Password SSH agent and local SSH keys are ready on this computer. 1Password asks you to confirm before signing."
          : "1Password SSH agent is ready on this computer. 1Password asks you to confirm before signing."}
      </p>
    ) : view?.sshAuth?.agent === "ssh-agent" ? (
      <p className="shield-servers__note">
        {view.sshAuth.localKeys
          ? "Your SSH agent and local SSH keys are ready on this computer."
          : "Your SSH agent is ready on this computer."}
      </p>
    ) : view?.sshAgent === "missing" && view.sshAuth?.localKeys === true ? (
      <OctantAlert layout="row">
        Local SSH keys were found, but no SSH agent is running for Octant. Start your SSH agent or
        1Password SSH agent so agents can sign in without reading key files.
      </OctantAlert>
    ) : view?.sshAgent === "missing" ? (
      <OctantAlert layout="row">{SHIELD_SSH_AGENT_MISSING_NOTE}</OctantAlert>
    ) : undefined;

  const projectView = showsChosenProject ? view?.project : undefined;
  const readingProject = projectId !== "" && loadedFor !== projectId;
  const override = projectView?.override ?? null;
  // A sheet may outlive a registry refresh. Keep its number and reserve a
  // separate key for discovered aliases that happen to look like server IDs.
  const serverNumbers = useDisplayNumbers([
    ...(view?.servers ?? []).map((server) => server.serverId),
    ...(view?.discoveredHosts ?? []).map((entry) => `found:${entry.alias}`),
    ...(override ?? []).map((server) => server.serverId),
    ...(sheet === undefined ? [] : [sheet.server.serverId]),
  ]);
  const sheetLabel = sheet && maskedServerLabel(serverNumbers, sheet.server.serverId);
  const problemFor = (scope: Problem["scope"]) =>
    problem?.scope !== scope
      ? undefined
      : display.enabled
        ? "The server settings could not be saved."
        : problem.message;
  const discoveryProblem = problemFor("ssh-discovery");
  const projectProblem = problemFor("project");

  // A Project's list is only ever saved whole, and only to the Project it was read for.
  const saveProject = (servers: ReadonlyArray<ShieldServerFields>) =>
    showsChosenProject
      ? send({ kind: "set-project-servers", projectId: chosenProject(), servers }, "project")
      : Promise.resolve(false);

  return (
    <ServerEditor
      busy={busy}
      serverNumbers={serverNumbers}
      discoveredHosts={view?.discoveredHosts}
      memberVersions={memberVersions}
      onAdd={(fields) => send({ kind: "register-server", server: fields }, "account")}
      onChange={(server, fields) =>
        send({ kind: "change-server", serverId: server.serverId, server: fields }, "account")
      }
      onClearProblem={() => setProblem(undefined)}
      onConnectSsh={
        memberInstall === undefined ? undefined : (server) => setSheet({ kind: "ssh", server })
      }
      onMakeComputer={
        memberInstall === undefined ? undefined : (server) => setSheet({ kind: "install", server })
      }
      onRemove={(server) => send({ kind: "remove-server", serverId: server.serverId }, "account")}
      onRemoveOctant={
        memberInstall === undefined ? undefined : (server) => setSheet({ kind: "remove", server })
      }
      onShowKey={showKey}
      onUpdateComputer={
        memberInstall === undefined ? undefined : (server) => setSheet({ kind: "update", server })
      }
      problem={problemFor("account")}
      servers={view?.servers ?? NO_SERVERS}
    >
      {({ add, rows }) =>
        props.children({
          serverNumbers,
          count: view?.servers.length,
          state,
          rows,
          frame: (section) => (
            <div
              className="shield-servers"
              data-focused={focused ? "true" : "false"}
              data-setting-id="shield-servers-list"
              ref={root}
              tabIndex={-1}
            >
              {section}
            </div>
          ),
          setup:
            view === undefined ? null : (
              <>
                {agentNote === undefined ? null : (
                  <div className="shield-servers__block">{agentNote}</div>
                )}
                {add}
                <SettingsFold
                  defaultOpen={override !== null}
                  state={
                    projectView === undefined
                      ? "Choose a Project to see or give it servers of its own"
                      : override === null
                        ? `${projectName} uses the account's servers`
                        : `${projectName} has its own servers`
                  }
                  title="Servers for one Project"
                >
                  {/* The picker is a row like every Settings control: its label and
                the fold's sentence at the start, the 180px select at the
                row's end. */}
                  <div className="shield-servers__picker">
                    <SettingRow
                      description={SHIELD_PROJECT_SERVERS_NOTE}
                      htmlFor={pickerId}
                      label="Project"
                      scope="host"
                      settingId="shield-servers-project"
                    >
                      <OctantSelectField
                        id={pickerId}
                        aria-label="Project"
                        onValueChange={chooseProject}
                        options={projectOptions}
                        value={selectedProject?.id ?? ""}
                      />
                    </SettingRow>
                  </div>
                  {readingProject ? (
                    <SettingsState kind="loading">Reading this Project's servers…</SettingsState>
                  ) : null}
                  {projectView === undefined ? null : (
                    <>
                      <div
                        aria-label={`Servers for ${projectName}`}
                        className="shield-servers__choice"
                        role="group"
                      >
                        <OctantButton
                          aria-pressed={override === null}
                          disabled={busy}
                          onClick={() => {
                            if (override === null) return;
                            void send(
                              { kind: "clear-project-override", projectId: chosenProject() },
                              "project",
                            );
                          }}
                          size="sm"
                          type="button"
                          variant={override === null ? "secondary" : "ghost"}
                        >
                          Use the account's servers
                        </OctantButton>
                        <OctantButton
                          aria-pressed={override !== null}
                          disabled={busy}
                          onClick={() => {
                            if (override !== null) return;
                            // The own list starts as a copy of the account list.
                            void saveProject((view?.servers ?? []).map(fieldsOf));
                          }}
                          size="sm"
                          type="button"
                          variant={override !== null ? "secondary" : "ghost"}
                        >
                          Use servers for this Project only
                        </OctantButton>
                      </div>
                      {override === null ? (
                        <>
                          <p className="shield-servers__note">
                            {projectName} uses the account's servers. Choose its own list to change
                            them for this Project only.
                          </p>
                          {projectProblem === undefined ? null : (
                            <OctantAlert layout="row" tone="danger">
                              {display.text(projectProblem)}
                            </OctantAlert>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="shield-servers__note">{projectName} has its own servers.</p>
                          <ServerEditor
                            busy={busy}
                            serverNumbers={serverNumbers}
                            forProject={projectName}
                            onAdd={(fields) => saveProject([...override.map(fieldsOf), fields])}
                            onChange={(server, fields) =>
                              saveProject(
                                override.map((entry) =>
                                  entry.serverId === server.serverId ? fields : fieldsOf(entry),
                                ),
                              )
                            }
                            onClearProblem={() => setProblem(undefined)}
                            onRemove={(server) =>
                              saveProject(
                                override
                                  .filter((entry) => entry.serverId !== server.serverId)
                                  .map(fieldsOf),
                              )
                            }
                            onShowKey={showKey}
                            problem={projectProblem}
                            servers={override}
                          >
                            {({ add, rows }) => (
                              <>
                                {override.length === 0 ? (
                                  <SettingsEmptyRow>No servers registered.</SettingsEmptyRow>
                                ) : (
                                  <div aria-label={`${projectName} servers`} role="group">
                                    {rows()}
                                  </div>
                                )}
                                {add}
                              </>
                            )}
                          </ServerEditor>
                        </>
                      )}
                    </>
                  )}
                </SettingsFold>
              </>
            ),
          permissions:
            view === undefined ? null : (
              <>
                <SettingRow
                  atDefault={view.localSshDiscovery !== true}
                  defaultValue="Off"
                  description="Lets agents see servers in your SSH config that you have not added here."
                  focused={props.focusedSetting === "shield-servers-ssh-discovery"}
                  label="Share local SSH config with agents"
                  more="This counts only with Strict off. Agents also learn whether local SSH keys or 1Password SSH agent are ready so they can suggest connecting over SSH. Unregistered servers still ask before connecting."
                  scope="host"
                  settingId="shield-servers-ssh-discovery"
                >
                  <OctantSwitch
                    checked={view.localSshDiscovery === true}
                    disabled={busy}
                    label="Share local SSH config with agents"
                    onCheckedChange={(enabled) =>
                      void send(
                        { kind: "set-local-ssh-discovery", enabled },
                        "account",
                        "ssh-discovery",
                      )
                    }
                  />
                </SettingRow>
                {discoveryProblem === undefined ? null : (
                  <OctantAlert layout="row" tone="danger">
                    {display.text(discoveryProblem)}
                  </OctantAlert>
                )}
                {/* That some actions always ask is what every profile shares, so
              it is the fold's closed line and its first sentence, not a
              loose note between the SSH notice and the list. */}
                <SettingsFold
                  focused={props.focusedSetting === "server-profiles"}
                  settingId="server-profiles"
                  state={SHIELD_SERVERS_ALWAYS_ASK_STATE}
                  title="What each profile allows"
                >
                  <p className="shield-servers__note">{SHIELD_SERVERS_ALWAYS_ASK_NOTE}</p>
                  <ul className="shield-servers__profiles">
                    {PROFILE_ORDER.map((id) => (
                      <li key={id}>
                        <strong>{PROFILE_LABELS[id]}:</strong> {PROFILE_EXPLANATIONS[id]}
                      </li>
                    ))}
                  </ul>
                </SettingsFold>
              </>
            ),
          sheets: (
            <>
              {sheet === undefined || memberInstall === undefined ? null : sheet.kind === "ssh" ? (
                <SshHostSessionSheet
                  maskedServerLabel={sheetLabel}
                  sshBrowser={props.sshBrowser}
                  memberInstall={memberInstall}
                  onAdopt={
                    memberVersions.has(String(sheet.server.serverId))
                      ? undefined
                      : () => setSheet({ kind: "adopt", server: sheet.server })
                  }
                  onClose={() => setSheet(undefined)}
                  server={sheet.server}
                />
              ) : sheet.kind === "install" || sheet.kind === "adopt" ? (
                <MemberInstallSheet
                  maskedServerLabel={sheetLabel}
                  adopt={sheet.kind === "adopt"}
                  client={{ memberInstall }}
                  onClose={() => setSheet(undefined)}
                  onOpenPrivateNetworkGuide={props.onOpenPrivateNetworkGuide}
                  server={sheet.server}
                />
              ) : sheet.kind === "update" ? (
                <MemberUpdateSheet
                  maskedServerLabel={sheetLabel}
                  client={{ memberInstall }}
                  onClose={() => setSheet(undefined)}
                  server={sheet.server}
                />
              ) : (
                <MemberRemovalSheet
                  maskedServerLabel={sheetLabel}
                  client={{ memberInstall }}
                  onClose={() => setSheet(undefined)}
                  server={sheet.server}
                />
              )}
            </>
          ),
        })
      }
    </ServerEditor>
  );
}

const NO_SERVERS: ReadonlyArray<ShieldServer> = [];

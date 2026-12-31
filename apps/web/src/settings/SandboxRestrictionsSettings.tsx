import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useId, useState, useRef } from "react";
import {
  decodeSandboxPolicy,
  decodeSandboxRestrictionsCommand,
  type SandboxPolicy,
  type SandboxRestrictionsScope,
  type SandboxRestrictionsSnapshot,
} from "@octant/contracts/sandbox-policy";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import {
  publishSandboxRestrictionsSnapshot,
  sandboxRestrictionsScopeKey,
  useSandboxRestrictionsSnapshot,
} from "../checkout/useSandboxRestrictionsSnapshot";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantFieldError } from "../ui/base/OctantField";
import {
  SettingsAddField,
  SettingsFold,
  SettingsSection,
  SettingRow,
  SettingsCompactRow,
  SettingsEmptyRow,
  SettingsState,
} from "./primitives";

export interface SandboxSettingsScope {
  readonly id: string;
  readonly label: string;
  readonly scope: SandboxRestrictionsScope;
}
export interface SandboxRestrictionsSettingsProps {
  readonly client: SandboxRestrictionsClient | undefined;
  readonly scopes?: ReadonlyArray<SandboxSettingsScope> | undefined;
  readonly initialScope?: SandboxRestrictionsScope | undefined;
  readonly focusedSetting?: string | undefined;
  /** Opens the page where Strict is chosen for new threads. */
  readonly onOpenStrict?: (() => void) | undefined;
}
const defaultScopes: ReadonlyArray<SandboxSettingsScope> = [
  {
    id: "code",
    label: "General threads",
    scope: { kind: "settings", mode: THREAD_ROUTE.checkout },
  },
  { id: "work", label: "Folder threads", scope: { kind: "settings", mode: THREAD_ROUTE.folder } },
];
const GENERAL_THREADS: SandboxRestrictionsScope = { kind: "settings", mode: THREAD_ROUTE.checkout };
const FOLDER_THREADS: SandboxRestrictionsScope = { kind: "settings", mode: THREAD_ROUTE.folder };

type StrictFacts = Pick<SandboxRestrictionsSnapshot, "strict" | "legacyStrict">;

/** Where the Strict choice shown for a scope comes from. */
const STRICT_SOURCE_WORDS: Readonly<
  Record<NonNullable<SandboxRestrictionsSnapshot["strictSource"]>, string>
> = {
  thread: "chosen on the thread",
  project: "chosen on its Project",
  settings: "chosen for new threads",
  default: "by default",
};

/** What a new thread starts with, before its Project or the thread itself says otherwise. */
export function strictForNewThreads(
  general: StrictFacts | undefined,
  folder: StrictFacts | undefined,
): string {
  if (general === undefined || folder === undefined) return "Reading whether Strict is on…";
  const [generalEarlier, folderEarlier] = [
    general.legacyStrict === true,
    folder.legacyStrict === true,
  ];
  if (generalEarlier || folderEarlier) {
    const kind = generalEarlier && folderEarlier ? "" : generalEarlier ? "general " : "folder ";
    return `An earlier choice still protects new ${kind}threads at Full access only. Choose On or Off to replace it.`;
  }
  const [generalOn, folderOn] = [general.strict === true, folder.strict === true];
  if (generalOn && folderOn)
    return "On for new threads, unless a Project or a thread turns it off.";
  if (!generalOn && !folderOn)
    return "Off for new threads, unless a Project or a thread turns it on.";
  return `On for new ${generalOn ? "general" : "folder"} threads and off for new ${generalOn ? "folder" : "general"} threads, unless a Project or a thread says otherwise.`;
}

/**
 * The characters of a scope's name that one line of its list holds: the list
 * grows with its longest choice, up to a menu's width. Fewer, and two sessions
 * that began alike read as one ("Session · Fix the…").
 */
const SCOPE_LABEL_CHARACTERS = 40;

/** A scope's name on one line: a long one is cut after its last whole word. */
export function sandboxScopeLabel(label: string): string {
  if (label.length <= SCOPE_LABEL_CHARACTERS) return label;
  const cut = label.slice(0, SCOPE_LABEL_CHARACTERS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > cut.indexOf("·") + 1 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const initialPolicy = (): SandboxPolicy =>
  decodeSandboxPolicy({
    schemaVersion: 1,
    revision: 0,
    filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
    network: "existing-policy",
    credentials: "existing-policy",
    hostServices: "existing-policy",
  });

type SandboxChange = {
  [Kind in import("@octant/contracts/sandbox-policy").SandboxRestrictionsCommand["kind"]]: Omit<
    Extract<
      import("@octant/contracts/sandbox-policy").SandboxRestrictionsCommand,
      { readonly kind: Kind }
    >,
    "expectedVersion"
  >;
}[import("@octant/contracts/sandbox-policy").SandboxRestrictionsCommand["kind"]];

export function SandboxRestrictionsSettings(props: SandboxRestrictionsSettingsProps) {
  const scopes = [...defaultScopes, ...(props.scopes ?? [])];
  const [scopeId, setScopeId] = useState(
    () =>
      scopes.find((choice) => JSON.stringify(choice.scope) === JSON.stringify(props.initialScope))
        ?.id ?? "code",
  );
  const scope = scopes.find((choice) => choice.id === scopeId)?.scope ?? defaultScopes[0]?.scope;
  const {
    snapshot,
    failed: loadFailed,
    refresh,
  } = useSandboxRestrictionsSnapshot(props.client, scope);
  const general = useSandboxRestrictionsSnapshot(props.client, GENERAL_THREADS);
  const folder = useSandboxRestrictionsSnapshot(props.client, FOLDER_THREADS);
  const [foldOpen, setFoldOpen] = useState<boolean>();
  const [path, setPath] = useState("");
  const [access, setAccess] = useState("read-only");
  const [serviceAddress, setServiceAddress] = useState("");
  const [serviceProblem, setServiceProblem] = useState<string>();
  const [folderProblem, setFolderProblem] = useState<string>();
  const serviceInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [drafts, setDrafts] = useState(
    () => new Map<string, { readonly policy: SandboxPolicy; readonly version: number }>(),
  );
  const pathId = useId();
  const serviceId = useId();
  const scopeKey = scope === undefined ? "" : sandboxRestrictionsScopeKey(scope);
  const savedDraft = drafts.get(scopeKey);
  const draft = savedDraft?.policy ?? snapshot?.policy ?? initialPolicy();
  useEffect(() => {
    if (props.initialScope !== undefined) {
      const choice = scopes.find(
        (item) => JSON.stringify(item.scope) === JSON.stringify(props.initialScope),
      );
      if (choice !== undefined) setScopeId(choice.id);
    }
  }, [JSON.stringify(props.initialScope)]);
  const updateDraft = (next: SandboxPolicy) => {
    if (snapshot === undefined) return;
    setDrafts((current) =>
      new Map(current).set(scopeKey, {
        policy: next,
        version: current.get(scopeKey)?.version ?? snapshot.version,
      }),
    );
  };
  const clearDraft = () =>
    setDrafts((current) => {
      if (current.get(scopeKey) !== savedDraft || savedDraft === undefined) return current;
      const next = new Map(current);
      next.delete(scopeKey);
      return next;
    });
  useEffect(() => setProblem(undefined), [props.client, scopeKey]);

  async function change(value: SandboxChange) {
    if (props.client === undefined || snapshot === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await props.client.change(
        decodeSandboxRestrictionsCommand({
          ...value,
          expectedVersion:
            value.kind === "set-policy"
              ? (savedDraft?.version ?? snapshot.version)
              : snapshot.version,
        }),
      );
      if (result.kind === "sandbox-restrictions-refused") {
        setProblem(
          result.reason === "stale-version" && savedDraft !== undefined
            ? `${result.message} Reload discards your draft.`
            : result.message,
        );
        return;
      }
      publishSandboxRestrictionsSnapshot(props.client, result);
      if (value.kind === "set-policy" || value.kind === "inherit-policy") clearDraft();
      if (sandboxRestrictionsScopeKey(result.scope) !== scopeKey) refresh();
    } catch {
      setProblem(
        "Sandbox restrictions could not be saved. Your draft is still here; retry or reload.",
      );
    } finally {
      setBusy(false);
    }
  }
  const addFolder = () => {
    try {
      const field = access === "read-only" ? "readOnlyRoots" : "readWriteRoots";
      const next = decodeSandboxPolicy({
        ...draft,
        filesystem: {
          ...draft.filesystem,
          [field]: [...new Set([...draft.filesystem[field], path.trim()])],
        },
      });
      updateDraft(next);
      setPath("");
      setFolderProblem(undefined);
    } catch {
      setFolderProblem("Type the full folder path, without . or .. in it.");
    }
  };
  const addService = () => {
    try {
      const match = /^(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})$/.exec(serviceAddress.trim());
      if (match === null) throw new Error("Invalid endpoint");
      const service = { host: match[1] === "[::1]" ? "::1" : match[1], port: Number(match[2]) };
      updateDraft(
        decodeSandboxPolicy({
          ...draft,
          hostServices: "blocked",
          localServices: [
            ...(draft.localServices ?? []).filter(
              (entry) => entry.host !== service.host || entry.port !== service.port,
            ),
            service,
          ],
        }),
      );
      setServiceAddress("");
      setServiceProblem(undefined);
      serviceInput.current?.focus();
    } catch {
      setServiceProblem("Use 127.0.0.1:port or [::1]:port, with a port from 1 to 65535.");
      serviceInput.current?.focus();
    }
  };
  const folders = [
    ...draft.filesystem.readOnlyRoots.map((root) => ({
      root,
      field: "readOnlyRoots" as const,
      label: "Read only",
    })),
    ...draft.filesystem.readWriteRoots.map((root) => ({
      root,
      field: "readWriteRoots" as const,
      label: "Read and write",
    })),
  ];
  const rowScope =
    snapshot?.scope.kind === "project"
      ? "project"
      : snapshot?.scope.kind === "session"
        ? "thread"
        : "host";
  // A host that cannot save a new policy holds the fields back, so nobody
  // fills in a form that has nowhere to go.
  const held = busy || snapshot?.enrollmentEnabled === false;
  const waiting = snapshot?.denials.length ?? 0;
  const saved = [snapshot, general.snapshot, folder.snapshot].filter(
    (read) => read !== undefined && read.source !== "legacy",
  );
  // The host applies saved protections only while Strict is on, so having some
  // is not the same as using them.
  const inUse = saved.some((read) => read?.strict === true);
  const unread = loadFailed || general.failed || folder.failed;
  // Protections someone saved, a refusal waiting for an answer and a link that
  // names a Project or a thread are why someone is here, and a failed read
  // offers Retry inside, so each opens the fold; the person's own click then
  // decides.
  const open =
    foldOpen ??
    (loadFailed ||
      saved.length > 0 ||
      waiting > 0 ||
      savedDraft !== undefined ||
      props.initialScope !== undefined);
  return (
    <SettingsSection
      title="Protections"
      description="Strict keeps a thread away from your sign-ins, SSH keys and cloud credentials, whatever access it has."
      id="settings-sandbox-restrictions"
    >
      {props.client === undefined ? (
        <SettingsState kind="empty">
          Protections are set on the computer running Octant.
        </SettingsState>
      ) : (
        <div className="setgroup">
          {/* One row says what Strict is now and where it is chosen; what a
              policy can hold waits in the fold under it until one is used. */}
          <SettingRow
            settingId="sandbox-strict"
            scope="host"
            label="Strict"
            description={
              general.failed || folder.failed
                ? "Octant could not read whether Strict is on."
                : strictForNewThreads(general.snapshot, folder.snapshot)
            }
            more="Each thread's Access decides when an agent asks you first. Strict adds a few more questions, such as before an agent makes a picture."
          >
            {props.onOpenStrict === undefined ? null : (
              <OctantButton
                aria-label="Open Threads to choose Strict"
                onClick={props.onOpenStrict}
                size="sm"
                variant="secondary"
              >
                Open Threads
              </OctantButton>
            )}
          </SettingRow>
          <SettingsFold
            onOpenChange={setFoldOpen}
            open={open}
            state={
              waiting > 0
                ? `${String(waiting)} blocked, waiting for an answer`
                : inUse
                  ? "In use"
                  : saved.length > 0
                    ? "Saved, but not used while Strict is off"
                    : unread
                      ? "Could not be read"
                      : snapshot === undefined
                        ? "Reading…"
                        : snapshot.enrollmentEnabled === false
                          ? "Custom protections can't be saved on this computer yet"
                          : "Standard"
            }
            title="Configure protections"
          >
            <div className="setgroup">
              <SettingRow
                settingId="sandbox-restrictions"
                scope={rowScope}
                focused={props.focusedSetting === "sandbox-restrictions"}
                label="Applies to"
                description="Which threads these protections are for."
                more="A thread's own choice counts first, then its Project's, then the one for General threads or Folder threads. None of them takes away a question an agent has to ask you."
              >
                <OctantSelectField
                  aria-label="Sandbox policy scope"
                  value={scopeId}
                  options={scopes.map((item) => ({
                    id: item.id,
                    label: sandboxScopeLabel(item.label),
                  }))}
                  disabled={busy}
                  onValueChange={setScopeId}
                />
              </SettingRow>
              {/* What Strict does here now is one notice, the last row of the
                group it is about: two or three info lines in a card of their
                own read as a second notice style (review, 2026-12-18). */}
              {snapshot === undefined ? null : (
                <OctantAlert layout="row">
                  <span>
                    {snapshot.legacyStrict === true
                      ? "An earlier choice protects Full access here"
                      : `Strict is ${snapshot.strict === true ? "on" : "off"} here`}
                    , {STRICT_SOURCE_WORDS[snapshot.strictSource ?? "default"]}. The protections
                    below work only while Strict is on.
                  </span>
                  {snapshot.enrollmentEnabled === false ? (
                    <span>
                      {" "}
                      New ones can't be saved on this computer yet; any saved before stay in place.
                    </span>
                  ) : null}
                  {snapshot.running ? (
                    <span>
                      {" "}
                      Work that is running keeps what it started with. Stop it and start again to
                      use a change.
                    </span>
                  ) : null}
                </OctantAlert>
              )}
            </div>
            {snapshot === undefined ? (
              <SettingsState kind={loadFailed ? "error" : "loading"}>
                {loadFailed
                  ? "Could not read sandbox restrictions."
                  : "Loading sandbox restrictions…"}
                {loadFailed ? <OctantButton onClick={refresh}>Retry</OctantButton> : null}
              </SettingsState>
            ) : (
              <>
                {/* The group's controls are as wide as its longest choice
                  ("Follow Safe networks settings"), so no choice is cut. */}
                <div className="setgroup sandbox-policy">
                  <SettingRow
                    settingId="sandbox-policy-summary"
                    scope={rowScope}
                    label="In force now"
                    description={snapshot.summary}
                  >
                    <span className="oct-meta">
                      {snapshot.running
                        ? snapshot.activeStrict === undefined
                          ? "Differs between running threads"
                          : snapshot.activeStrict === true
                            ? snapshot.activeLegacyStrict
                              ? "Legacy sandbox on for running work"
                              : "Strict on for running work"
                            : "Strict off for running work"
                        : snapshot.strict === true
                          ? snapshot.legacyStrict
                            ? "Legacy sandbox on"
                            : "Strict on"
                          : "Strict off"}
                      {snapshot.pending === true ? " · a change waits for new work" : ""}
                    </span>
                  </SettingRow>
                  <SettingRow
                    settingId="sandbox-policy-folders"
                    scope={rowScope}
                    label="Allowed folders"
                    description="With Strict on, the folders agents may use besides the Project's own."
                    more="The Project's own folder stays writable, except with Plan access."
                  >
                    <span className="oct-meta">
                      {folders.length} extra {folders.length === 1 ? "folder" : "folders"}
                    </span>
                  </SettingRow>
                  {folders.map(({ root, field, label }) => (
                    <SettingsCompactRow
                      labelWraps
                      key={`${field}:${root}`}
                      label={root}
                      meta={label}
                    >
                      <OctantButton
                        disabled={held}
                        variant="ghost"
                        onClick={() =>
                          updateDraft({
                            ...draft,
                            filesystem: {
                              ...draft.filesystem,
                              [field]: draft.filesystem[field].filter((item) => item !== root),
                            },
                          })
                        }
                        aria-label={`Remove ${label.toLowerCase()} folder ${root}`}
                      >
                        Remove
                      </OctantButton>
                    </SettingsCompactRow>
                  ))}
                  <SettingRow
                    settingId="sandbox-policy-add-folder"
                    scope={rowScope}
                    label="Add folder"
                    description="Type the full path of a folder on this computer."
                  >
                    <SettingsAddField
                      addDisabled={held || path.trim() === ""}
                      error={
                        folderProblem === undefined ? undefined : (
                          <OctantFieldError id={`${pathId}-error`}>
                            {folderProblem}
                          </OctantFieldError>
                        )
                      }
                      onAdd={addFolder}
                    >
                      <label className="sr-only" htmlFor={pathId}>
                        Allowed folder path
                      </label>
                      <OctantInput
                        id={pathId}
                        value={path}
                        onChange={(event) => {
                          setPath(event.target.value);
                          setFolderProblem(undefined);
                        }}
                        aria-invalid={folderProblem !== undefined}
                        aria-describedby={
                          folderProblem === undefined ? undefined : `${pathId}-error`
                        }
                        disabled={held}
                        placeholder="/path/to/shared-library"
                      />
                      <OctantSelectField
                        aria-label="Folder access"
                        value={access}
                        onValueChange={setAccess}
                        disabled={held}
                        options={[
                          { id: "read-only", label: "Read only" },
                          { id: "read-write", label: "Read and write" },
                        ]}
                      />
                    </SettingsAddField>
                  </SettingRow>
                  <SettingRow
                    settingId="sandbox-policy-blocked-actions"
                    scope={rowScope}
                    label="Blocked actions"
                    description="With Strict on, what agents run cannot write outside the allowed folders."
                  >
                    <span className="oct-meta">
                      {snapshot.strict === true ? "In force" : "Off while Strict is off"}
                    </span>
                  </SettingRow>
                  <SettingRow
                    settingId="sandbox-policy-network"
                    scope={rowScope}
                    label="Network"
                    description="Where agents may connect while Strict is on."
                    more="The connection to the model and Octant's own tools are not affected."
                  >
                    <OctantSelectField
                      aria-label="Sandbox network"
                      value={draft.network}
                      disabled={held}
                      options={[
                        { id: "existing-policy", label: "Follow Safe networks settings" },
                        { id: "deny", label: "Block network access" },
                        ...(draft.network === "unrestricted"
                          ? [
                              {
                                id: "unrestricted",
                                label:
                                  "Unrestricted (an earlier choice; Network limits still apply under Strict)",
                              },
                            ]
                          : []),
                      ]}
                      onValueChange={(network) => {
                        if (
                          network === "deny" ||
                          network === "unrestricted" ||
                          network === "existing-policy"
                        )
                          updateDraft({ ...draft, network });
                      }}
                    />
                  </SettingRow>
                  <SettingRow
                    settingId="sandbox-policy-services"
                    scope={rowScope}
                    label="Local services"
                    description="Whether Strict keeps agents away from other programs running on this computer."
                    more="The connection to the provider and Octant's own tools are not affected."
                  >
                    <OctantSelectField
                      aria-label="Strict local services"
                      value={draft.hostServices}
                      disabled={held || !snapshot.capabilities.blockedHostServices}
                      options={[
                        { id: "existing-policy", label: "Standard Strict rules" },
                        { id: "blocked", label: "Block local services" },
                      ]}
                      onValueChange={(hostServices) => {
                        if (hostServices === "existing-policy" || hostServices === "blocked")
                          updateDraft({
                            ...draft,
                            hostServices,
                            ...(hostServices === "existing-policy" ? { localServices: [] } : {}),
                          });
                      }}
                    />
                  </SettingRow>
                  <SettingRow
                    settingId="sandbox-policy-local-services"
                    scope={rowScope}
                    label="Local service exceptions"
                    description="The address and port of a service agents may still use."
                    more="Adding one blocks all other local services while Strict is on. Agents can do whatever that service can do, also outside the Project."
                  >
                    {/* The address field and Add end the row like every other
                      control; the endpoints already let through are rows of
                      their own under it, each with Remove. */}
                    <SettingsAddField
                      addDisabled={
                        held ||
                        !snapshot.capabilities.blockedHostServices ||
                        serviceAddress.trim() === ""
                      }
                      addName="Add local service"
                      error={
                        serviceProblem === undefined ? undefined : (
                          <OctantFieldError id={`${serviceId}-error`}>
                            {serviceProblem}
                          </OctantFieldError>
                        )
                      }
                      onAdd={addService}
                    >
                      <label className="sr-only" htmlFor={serviceId}>
                        Local service address and port
                      </label>
                      <OctantInput
                        id={serviceId}
                        ref={serviceInput}
                        value={serviceAddress}
                        onChange={(event) => {
                          setServiceAddress(event.target.value);
                          setServiceProblem(undefined);
                        }}
                        disabled={held || !snapshot.capabilities.blockedHostServices}
                        placeholder="127.0.0.1:5173"
                        aria-invalid={serviceProblem !== undefined}
                        aria-describedby={
                          serviceProblem === undefined ? undefined : `${serviceId}-error`
                        }
                      />
                    </SettingsAddField>
                  </SettingRow>
                  {(draft.localServices ?? []).map((service) => {
                    const endpoint = `${service.host === "::1" ? "[::1]" : service.host}:${service.port}`;
                    return (
                      <SettingsCompactRow key={endpoint} label={endpoint}>
                        <OctantButton
                          variant="ghost"
                          disabled={held}
                          aria-label={`Remove local service ${endpoint}`}
                          onClick={() =>
                            updateDraft({
                              ...draft,
                              localServices: draft.localServices?.filter(
                                (entry) => entry !== service,
                              ),
                            })
                          }
                        >
                          Remove
                        </OctantButton>
                      </SettingsCompactRow>
                    );
                  })}
                  <SettingRow
                    settingId="sandbox-policy-credentials"
                    scope={rowScope}
                    label="Personal files and credentials"
                    description="With Strict on, no agent can open what Protected files lists above."
                    more="Each provider still signs in its own way. A saved credential command still asks you to approve each run, and the account it uses, in Password manager."
                  >
                    <span className="oct-meta">
                      {snapshot.strict === true ? "In force" : "Off while Strict is off"}
                    </span>
                  </SettingRow>
                  {/* The limitations are reference: one fold row, closed, the
                    last setting row of the group like every Settings fold. */}
                  <SettingsFold title="Advanced protections and limitations">
                    {snapshot.limitations.map((limitation) => (
                      <p className="oct-meta" key={limitation}>
                        {limitation}
                      </p>
                    ))}
                    {(snapshot.runtimeDetails ?? []).map((details, index) => (
                      <div key={`${details.backend}:${index}`}>
                        <p className="oct-meta">
                          {details.provider} · {details.backend}
                        </p>
                        <p className="oct-meta">
                          Can also read: {details.reads.join(", ") || "nothing more"}
                        </p>
                        <p className="oct-meta">
                          Can also write: {details.writes.join(", ") || "nothing more"}
                        </p>
                        <p className="oct-meta">
                          Home and sign-in folders it may reach:{" "}
                          {details.authentication.join(", ") || "none"}
                        </p>
                      </div>
                    ))}
                    {(snapshot.runtimeDetails?.length ?? 0) === 0 ? (
                      <p className="oct-meta">
                        What a turn under Strict may also read and write shows here while it runs.
                      </p>
                    ) : null}
                    <p className="oct-meta">
                      Browser actions, external connectors and remote provider calls use their
                      separate permissions.
                    </p>
                  </SettingsFold>
                  <SettingRow
                    settingId="sandbox-policy-denials"
                    scope={rowScope}
                    label="Recently blocked actions"
                    description="What Strict refused lately, to allow or keep blocked."
                  >
                    {snapshot.denials.length === 0 ? null : (
                      <span className="oct-meta">{`${snapshot.denials.length} waiting`}</span>
                    )}
                  </SettingRow>
                  {/* Nothing refused is the page's one grey line where the
                    refusals would be, not a word at the row's end. */}
                  {snapshot.denials.length === 0 ? (
                    <SettingsEmptyRow>Nothing has been blocked lately.</SettingsEmptyRow>
                  ) : null}
                  {snapshot.denials.map((denial) => (
                    <div key={denial.id} className="sandbox-policy__denial">
                      <p>
                        {denial.message} {denial.count > 1 ? `(${denial.count} attempts)` : ""}
                      </p>
                      <p className="oct-meta">{denial.remedy}</p>
                      {denial.grantable ? (
                        <p className="oct-meta">
                          Allows {denial.operation} access to {denial.resource}. This is saved for
                          later runs and does not turn Strict on.
                          {denial.localService === undefined
                            ? null
                            : " Agents can then do whatever that service can do, also outside the Project. Other local services stay blocked."}
                        </p>
                      ) : null}
                      {/* The refusal first and the widest grant before the narrowest, as on
                          the notice in the thread. */}
                      <div className="settings-view__actions">
                        <OctantButton
                          disabled={busy}
                          variant="secondary"
                          onClick={() => void change({ kind: "keep-blocked", denialId: denial.id })}
                        >
                          Keep blocked
                        </OctantButton>
                        {denial.grantable ? (
                          <>
                            <OctantButton
                              disabled={busy}
                              variant="secondary"
                              onClick={() =>
                                void change({
                                  kind: "grant-denial",
                                  denialId: denial.id,
                                  duration: "project",
                                })
                              }
                            >
                              Remember for this Project
                            </OctantButton>
                            <OctantButton
                              disabled={busy}
                              variant="secondary"
                              onClick={() =>
                                void change({
                                  kind: "grant-denial",
                                  denialId: denial.id,
                                  duration: "session",
                                })
                              }
                            >
                              Allow for this session
                            </OctantButton>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {/* Saving acts on the whole draft above, so it is the group's
                    last row, its buttons at the row's end like every control. */}
                  <SettingRow
                    settingId="sandbox-policy-save"
                    scope={rowScope}
                    label="Save these protections"
                    description="They apply to new runs while Strict is on."
                  >
                    <div className="sandbox-policy__actions">
                      <OctantButton
                        disabled={busy}
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          clearDraft();
                          setProblem(undefined);
                          refresh();
                        }}
                      >
                        Reload
                      </OctantButton>
                      <OctantButton
                        disabled={busy || snapshot.source === "legacy"}
                        variant="secondary"
                        onClick={() =>
                          void change({ kind: "inherit-policy", scope: snapshot.scope })
                        }
                      >
                        Clear the choice made here
                      </OctantButton>
                      <OctantButton
                        disabled={held}
                        onClick={() =>
                          void change({ kind: "set-policy", scope: snapshot.scope, policy: draft })
                        }
                      >
                        {busy ? "Saving…" : "Save protections"}
                      </OctantButton>
                    </div>
                  </SettingRow>
                </div>
                {/* Saving is the section's answer, not a field's: a notice under the group. */}
                {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
              </>
            )}
          </SettingsFold>
        </div>
      )}
    </SettingsSection>
  );
}

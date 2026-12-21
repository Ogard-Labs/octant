import { useEffect, useId, useState, useRef } from "react";
import {
  decodeSandboxPolicy,
  decodeSandboxRestrictionsCommand,
  type SandboxPolicy,
  type SandboxRestrictionsScope,
} from "@octant/contracts/sandbox-policy";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import {
  publishSandboxRestrictionsSnapshot,
  sandboxRestrictionsScopeKey,
  useSandboxRestrictionsSnapshot,
} from "../code/useSandboxRestrictionsSnapshot";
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
}
const defaultScopes: ReadonlyArray<SandboxSettingsScope> = [
  { id: "code", label: "General threads", scope: { kind: "settings", mode: "code" } },
  { id: "work", label: "Older folder threads", scope: { kind: "settings", mode: "work" } },
];
/**
 * The characters of a scope's name that two lines of its 180px list hold.
 * Its list is as wide as the select, so a session named for a long thread
 * wrapped onto a third line. One line held nine characters of a thread's
 * title, and two sessions that began alike read as one ("Session · Fix the…").
 */
const SCOPE_LABEL_CHARACTERS = 40;

/** A scope's name on two lines at most: a long one is cut after its last whole word. */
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
      setFolderProblem("Use an absolute folder path without . or .. segments.");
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
  return (
    <SettingsSection
      title="Configure protections"
      description="Configure supported protections for Strict. Saving a policy keeps your Strict choice unchanged."
      id="settings-sandbox-restrictions"
    >
      {props.client === undefined ? (
        <SettingsState kind="empty">
          Connect to this computer to review its sandbox restrictions.
        </SettingsState>
      ) : (
        <>
          {/* Rows sit in the section's card, like every other Settings page;
              drawn straight on the page they read as loose text (maintainer
              request, 2026-11-29). */}
          <div className="setgroup">
            <SettingRow
              settingId="sandbox-restrictions"
              scope={
                snapshot?.scope.kind === "project"
                  ? "project"
                  : snapshot?.scope.kind === "session"
                    ? "thread"
                    : "host"
              }
              focused={props.focusedSetting === "sandbox-restrictions"}
              label="Applies to"
              description="Session choices override Project choices, which override Settings."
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
                  {snapshot.legacyStrict === true ? "Legacy sandbox is" : "Strict is"}{" "}
                  {snapshot.strict === true ? "on" : "off"} · {snapshot.strictSource ?? "default"}.
                  Saved protections apply when Strict is on; required approvals remain.
                </span>
                {snapshot.enrollmentEnabled === false ? (
                  <span>
                    {" "}
                    New policy enrollment is unavailable on this computer. Review Advanced
                    protections and limitations; saved restrictions remain enforced.
                  </span>
                ) : null}
                {snapshot.running ? (
                  <span>
                    {" "}
                    Running work keeps its admitted policy. Stop the affected turn or terminal and
                    start a new run to apply changes; changing settings cannot alter a running
                    process.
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
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Effective protection"
                  description={snapshot.summary}
                >
                  <span className="oct-meta">
                    {snapshot.running
                      ? snapshot.activeStrict === undefined
                        ? "Multiple running protection states"
                        : snapshot.activeStrict === true
                          ? snapshot.activeLegacyStrict
                            ? "Legacy sandbox active"
                            : "Strict active"
                          : "Strict off for this turn"
                      : snapshot.strict === true
                        ? snapshot.legacyStrict
                          ? "Legacy sandbox on"
                          : "Strict on"
                        : "Strict off"}
                    {snapshot.pending === true ? " · changes pending" : ""}
                  </span>
                </SettingRow>
                <SettingRow
                  settingId="sandbox-policy-folders"
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Allowed folders"
                  description="The Project remains writable; add only the extra folders this work needs."
                >
                  <span className="oct-meta">{folders.length} extra folders</span>
                </SettingRow>
                {folders.map(({ root, field, label }) => (
                  <SettingsCompactRow labelWraps key={`${field}:${root}`} label={root} meta={label}>
                    <OctantButton
                      disabled={busy}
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
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Add folder"
                  description="Use the exact folder on this computer."
                >
                  <SettingsAddField
                    error={
                      folderProblem === undefined ? undefined : (
                        <OctantFieldError id={`${pathId}-error`}>{folderProblem}</OctantFieldError>
                      )
                    }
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
                      aria-describedby={folderProblem === undefined ? undefined : `${pathId}-error`}
                      disabled={busy}
                      placeholder="/path/to/shared-library"
                    />
                    <OctantSelectField
                      aria-label="Folder access"
                      value={access}
                      onValueChange={setAccess}
                      disabled={busy}
                      options={[
                        { id: "read-only", label: "Read only" },
                        { id: "read-write", label: "Read and write" },
                      ]}
                    />
                    <OctantButton disabled={busy || path.trim() === ""} onClick={addFolder}>
                      Add
                    </OctantButton>
                  </SettingsAddField>
                </SettingRow>
                <SettingRow
                  settingId="sandbox-policy-blocked-actions"
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Blocked actions"
                  description="Writes outside allowed folders and Octant administration stay confined."
                >
                  <span className="oct-meta">
                    {snapshot.strict === true ? "Strict boundary" : "Saved for Strict"}
                  </span>
                </SettingRow>
                <SettingRow
                  settingId="sandbox-policy-network"
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Network"
                  description="The model connection and Octant's tool bridges remain separate channels."
                >
                  <OctantSelectField
                    aria-label="Sandbox network"
                    value={draft.network}
                    disabled={busy}
                    options={[
                      { id: "existing-policy", label: "Follow Safe networks settings" },
                      { id: "deny", label: "Block network access" },
                      ...(draft.network === "unrestricted"
                        ? [
                            {
                              id: "unrestricted",
                              label:
                                "Unrestricted (previous choice; cannot bypass Strict Network limits)",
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
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Local services"
                  description="Configure whether Strict blocks ambient local services."
                  more="Provider and Octant control bridges remain separate."
                >
                  <OctantSelectField
                    aria-label="Strict local services"
                    value={draft.hostServices}
                    disabled={busy || !snapshot.capabilities.blockedHostServices}
                    options={[
                      { id: "existing-policy", label: "Standard Strict rules" },
                      { id: "blocked", label: "Block ambient local services" },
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
                  scope={
                    snapshot.scope.kind === "project"
                      ? "project"
                      : snapshot.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Local service exceptions"
                  description="Allow an exact address and port through the proxy while blocking other ambient local services."
                  more="The service's effects are a separate authority."
                >
                  {/* The address field and Add end the row like every other
                      control; the endpoints already let through are rows of
                      their own under it, each with Remove. */}
                  <SettingsAddField
                    error={
                      serviceProblem === undefined ? undefined : (
                        <OctantFieldError id={`${serviceId}-error`}>
                          {serviceProblem}
                        </OctantFieldError>
                      )
                    }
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
                      disabled={busy || !snapshot.capabilities.blockedHostServices}
                      placeholder="127.0.0.1:5173"
                      aria-invalid={serviceProblem !== undefined}
                      aria-describedby={
                        serviceProblem === undefined ? undefined : `${serviceId}-error`
                      }
                    />
                    <OctantButton
                      aria-label="Add local service"
                      disabled={
                        busy ||
                        !snapshot.capabilities.blockedHostServices ||
                        serviceAddress.trim() === ""
                      }
                      onClick={addService}
                      variant="secondary"
                    >
                      Add
                    </OctantButton>
                  </SettingsAddField>
                </SettingRow>
                {(draft.localServices ?? []).map((service) => {
                  const endpoint = `${service.host === "::1" ? "[::1]" : service.host}:${service.port}`;
                  return (
                    <SettingsCompactRow key={endpoint} label={endpoint}>
                      <OctantButton
                        variant="ghost"
                        disabled={busy}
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
                  scope={
                    snapshot?.scope.kind === "project"
                      ? "project"
                      : snapshot?.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Personal files and credentials"
                  description="Protected-file rules stay active."
                  more="Providers sign in through their own channel. A saved credential command still asks you to approve each run, and the account it uses, in Secret stores."
                >
                  <span className="oct-meta">
                    {snapshot.strict === true ? "Standard Strict rules" : "Saved for Strict"}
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
                  scope={
                    snapshot.scope.kind === "project"
                      ? "project"
                      : snapshot.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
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
                        Grant {denial.operation} access to {denial.resource}. Saved for future runs;
                        this does not enable Strict.
                        {denial.localService === undefined
                          ? null
                          : " This permits the named service's effects as a separate authority; other ambient local services stay blocked."}
                      </p>
                    ) : null}
                    <div className="settings-view__actions">
                      {denial.grantable ? (
                        <>
                          <OctantButton
                            disabled={busy}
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
                        </>
                      ) : null}
                      <OctantButton
                        disabled={busy}
                        variant="ghost"
                        onClick={() => void change({ kind: "keep-blocked", denialId: denial.id })}
                      >
                        Keep blocked
                      </OctantButton>
                    </div>
                  </div>
                ))}
                {/* Saving acts on the whole draft above, so it is the group's
                    last row, its buttons at the row's end like every control. */}
                <SettingRow
                  settingId="sandbox-policy-save"
                  scope={
                    snapshot.scope.kind === "project"
                      ? "project"
                      : snapshot.scope.kind === "session"
                        ? "thread"
                        : "host"
                  }
                  label="Save these protections"
                  description="They apply to new runs while Strict is on."
                >
                  <div className="sandbox-policy__actions">
                    <OctantButton
                      disabled={busy}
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
                      onClick={() => void change({ kind: "inherit-policy", scope: snapshot.scope })}
                    >
                      Use inherited policy
                    </OctantButton>
                    <OctantButton
                      disabled={busy || snapshot.enrollmentEnabled === false}
                      onClick={() =>
                        void change({ kind: "set-policy", scope: snapshot.scope, policy: draft })
                      }
                    >
                      {busy ? "Saving…" : "Save sandbox restrictions"}
                    </OctantButton>
                  </div>
                </SettingRow>
              </div>
              {/* Saving is the section's answer, not a field's: a notice under the group. */}
              {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
            </>
          )}
        </>
      )}
    </SettingsSection>
  );
}

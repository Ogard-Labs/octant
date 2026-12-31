import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import {
  AGENT_GRANT_LEVELS,
  AGENT_GRANT_MODES,
  AGENT_GRANT_OPT_IN_TOOLS,
  AgentAccessResult,
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeHostAnswer,
  decodeProjectId,
  type AgentAccessCommand,
  type AgentGrantId,
  type AgentOAuthConnectionId,
  type AgentGrantLevel,
  type AgentGrantMode,
  type AgentGrantScope,
  type AgentGrantTool,
  type AgentGrantView,
} from "@octant/contracts";
import { accessLevelName } from "@octant/domain/access-level-names";
import {
  DEFAULT_AGENT_TOOLS,
  READ_ONLY_AGENT_TOOLS,
  isReadOnlyAgentGrant,
} from "@octant/domain/agent-grant-tools";
import { useCallback, useId, useRef, useState, type RefObject } from "react";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { failureMessage } from "../lib/failureMessage";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import type { AgentAccessAdministrationBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import {
  OctantField,
  OctantFieldError,
  OctantFieldGroup,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { THREAD_SCOPE_LABELS } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { useAgentEndpoints, type AgentEndpointSources } from "./agentEndpoints";
import { ConnectAnApp } from "./ConnectAnApp";
import { SignedInApps, SignInCodePanel, type SignInCodeShown } from "./SignInApp";
import "./agent-grant-dialog.css";

/**
 * A key that has just claimed a connection code waits for the person to
 * confirm it, and the code lapses after five minutes, so the list is read
 * every few seconds while it is in view.
 */
const REFRESH_MS = 5_000;

const OPT_IN_TOOL_LABELS: Readonly<Record<(typeof AGENT_GRANT_OPT_IN_TOOLS)[number], string>> = {
  answer_question: "Let it answer its threads' questions",
  archive_thread: "Let it archive and restore its threads",
  set_thread_model: "Let it change the model of its threads",
};
const LAST_SOURCE_LABELS: Readonly<Record<NonNullable<AgentGrantView["lastSourceClass"]>, string>> =
  {
    loopback: "on this computer",
    "lan-private": "over your LAN",
    tailscale: "over Tailscale",
  };

type Answer = AgentAccessResult;
type Message = { readonly kind: "success" | "error"; readonly text: string };
/** Shown once after a grant is made or a code or key is issued, then gone. */
type OneTime = {
  readonly grantId: AgentGrantId;
  readonly grantName: string;
  readonly connectionCode?: string;
  readonly directKey?: { readonly key: string; readonly endpoint: string };
};

/**
 * Settings › Computers & devices › Agent access. With `administration` (a local
 * window's desktop bridge, or a browser the host's own person paired, whose
 * commands travel over its session) it makes, changes, and revokes grants,
 * issues connection codes, and confirms the keys that claim them. Any other
 * paired device sees the same list and can revoke, because revoking only takes
 * authority away; everything else stays with the host's person.
 */
export function AgentAccessSettingsSection(props: {
  readonly administration?: AgentAccessAdministrationBridge;
  readonly client?: AgentGrantClient;
  readonly projectNames: ReadonlyMap<string, string>;
  /**
   * False on a device paired Read only: it may revoke, but the host refuses
   * its request to stop the turns that were running, so the choice is not offered.
   */
  readonly canStopTurns?: boolean;
  /** Where the host's addresses are known, for the address an app signs in at. */
  readonly endpoints?: AgentEndpointSources;
}) {
  const { administration, client } = props;
  const canStopTurns = props.canStopTurns !== false;
  const [grants, setGrants] = useState<ReadonlyArray<AgentGrantView>>();
  const [message, setMessage] = useState<Message>();
  const [busy, setBusy] = useState(false);
  const [oneTime, setOneTime] = useState<OneTime>();
  const [signInCode, setSignInCode] = useState<SignInCodeShown>();
  const { endpoints, listenerOff } = useAgentEndpoints(props.endpoints);
  const [editing, setEditing] = useState<AgentGrantView | "new">();
  const [revoking, setRevoking] = useState<AgentGrantView>();
  const [removingKey, setRemovingKey] = useState<{
    readonly view: AgentGrantView;
    readonly keyLabel: string;
    readonly fingerprint: string;
  }>();
  const [stopTurns, setStopTurns] = useState(false);
  const revokeOpener = useRef<HTMLElement | null>(null);
  const grantOpener = useRef<HTMLElement | null>(null);
  const connectOpener = useRef<HTMLButtonElement>(null);
  const connectTitleId = useId();
  const [connecting, setConnecting] = useState(false);
  const removeKeyOpener = useRef<HTMLElement | null>(null);

  const send = useCallback(
    async (command: AgentAccessCommand): Promise<Answer> => {
      if (administration === undefined) throw new Error("Only this computer can do that.");
      const answer = await administration.agentAccessRequest({ kind: "command", command });
      return decodeHostAnswer(AgentAccessResult)(answer.body);
    },
    [administration],
  );

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      let answer: Answer;
      if (administration !== undefined) {
        const listed = await administration.agentAccessRequest({ kind: "list" });
        answer = decodeHostAnswer(AgentAccessResult)(listed.body);
      } else if (client !== undefined) {
        answer = await client.grants(signal);
      } else {
        return;
      }
      if (answer.kind === "grants") setGrants(answer.grants);
    },
    [administration, client],
  );
  useVisibleRefresh(refresh, undefined, REFRESH_MS);

  const act = async (work: () => Promise<Message | undefined>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await work();
      if (next !== undefined) setMessage(next);
    } catch (error) {
      setMessage({ kind: "error", text: failureMessage(error, "Agent access is unavailable.") });
    } finally {
      setBusy(false);
      await refresh().catch(() => undefined);
    }
  };

  const makeSignInCode = (grantId: AgentGrantId, grantName: string) =>
    act(async () => {
      const answer = await send({ kind: "issue-sign-in-code", grantId });
      if (answer.kind !== "sign-in-code") return refusal(answer);
      setSignInCode({ grantName, code: answer.code, expiresAt: answer.expiresAt });
      return undefined;
    });

  const signOutApp = (
    grantId: AgentGrantId,
    connectionId: AgentOAuthConnectionId,
    clientName: string,
  ) =>
    act(async () => {
      const answer = await send({ kind: "sign-out-app", grantId, connectionId });
      return answer.kind === "refused"
        ? refusal(answer)
        : { kind: "success", text: `Signed out ${clientName}.` };
    });

  const refusal = (answer: Answer): Message | undefined =>
    answer.kind === "refused" ? { kind: "error", text: answer.message } : undefined;

  const save = (draft: GrantDraft) =>
    act(async () => {
      if (editing === "new") {
        const created = await send({
          kind: "create",
          draft: { name: draft.name, scope: draft.scope, days: draft.days },
        });
        if (created.kind !== "grant") return refusal(created);
        const grantId = created.grant.grant.grantId;
        const ticket = await send({ kind: "issue-ticket", grantId });
        const direct = draft.scope.direct
          ? await send({ kind: "rotate-direct-key", grantId })
          : undefined;
        const connectionCode = ticket.kind === "ticket" ? ticket.connectionCode : undefined;
        const directKey =
          direct?.kind === "direct-key"
            ? { key: direct.key, endpoint: direct.endpoint }
            : undefined;
        setEditing(undefined);
        if (connectionCode !== undefined || directKey !== undefined) {
          setOneTime({
            grantId,
            grantName: draft.name,
            ...(connectionCode === undefined ? {} : { connectionCode }),
            ...(directKey === undefined ? {} : { directKey }),
          });
        } else {
          setOneTime(undefined);
        }
        const ticketRefusal = ticket.kind === "ticket" ? undefined : refusal(ticket);
        const directRefusal =
          direct === undefined || direct.kind === "direct-key" ? undefined : refusal(direct);
        if (ticketRefusal !== undefined && directRefusal !== undefined) {
          return {
            kind: "error",
            text:
              ticketRefusal.text === directRefusal.text
                ? ticketRefusal.text
                : `${ticketRefusal.text} ${directRefusal.text}`,
          };
        }
        return ticketRefusal ?? directRefusal;
      }
      if (editing === undefined) return undefined;
      const changed = await send({
        kind: "change",
        grantId: editing.grant.grantId,
        expectedGeneration: editing.grant.generation,
        name: draft.name,
        scope: draft.scope,
      });
      if (changed.kind === "refused") return refusal(changed);
      setEditing(undefined);
      return { kind: "success", text: `Changed ${draft.name}.` };
    });

  const revoke = (view: AgentGrantView) =>
    act(async () => {
      const request = { grantId: view.grant.grantId, stopRunningTurns: canStopTurns && stopTurns };
      const answer =
        administration !== undefined
          ? await send({ kind: "revoke", ...request })
          : client !== undefined
            ? await client.revoke(request)
            : undefined;
      setRevoking(undefined);
      if (answer === undefined) return undefined;
      return answer.kind === "done"
        ? { kind: "success", text: `Revoked ${view.grant.name}.` }
        : refusal(answer);
    });

  const active = grants?.filter((view) => view.grant.state === "active") ?? [];
  const revoked = grants?.filter((view) => view.grant.state === "revoked") ?? [];

  return (
    <SettingsSection title="Agent access">
      <div className="setgroup">
        {/* The grants lead the group, so the line that says none has access is its
            first row, as every empty line in Settings is; under the add row it read
            as a plain row of its own. */}
        {grants === undefined ? (
          <SettingsState kind="loading">Reading agent grants…</SettingsState>
        ) : grants.length === 0 ? (
          <SettingsState kind="empty">No agent or app has been given access yet.</SettingsState>
        ) : null}
        {[...active, ...revoked].map((view) => (
          <SettingRow
            description={grantSummary(view, props.projectNames)}
            key={String(view.grant.grantId)}
            label={
              view.grant.state === "revoked" ? `${view.grant.name} (revoked)` : view.grant.name
            }
            scope="app"
            settingId={`agent-grant-${String(view.grant.grantId)}`}
          >
            {view.grant.state === "revoked" ? null : (
              <div className="settings-panel__stack">
                {administration === undefined
                  ? null
                  : view.pendingClaims.map((claim) => (
                      <div className="host-settings__controls" key={claim.fingerprint}>
                        <span className="oct-meta">
                          {`${claim.label} wants to connect with key ${shortFingerprint(claim.fingerprint)}. Confirm only if the agent's computer shows the same.`}
                        </span>
                        <OctantButton
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              const answer = await send({
                                kind: "confirm-key",
                                grantId: view.grant.grantId,
                                fingerprint: claim.fingerprint,
                              });
                              return answer.kind === "refused"
                                ? refusal(answer)
                                : { kind: "success", text: `${view.grant.name} can connect now.` };
                            })
                          }
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Confirm key
                        </OctantButton>
                      </div>
                    ))}
                {administration === undefined ? null : null}
                <SignedInApps
                  busy={busy}
                  view={view}
                  {...(administration === undefined
                    ? {}
                    : {
                        onSignOut: (connectionId: AgentOAuthConnectionId, clientName: string) =>
                          void signOutApp(view.grant.grantId, connectionId, clientName),
                      })}
                />
                {administration === undefined
                  ? null
                  : view.grant.keys.map((key) => (
                      <div className="host-settings__controls" key={key.fingerprint}>
                        <span className="oct-meta">{`${key.label} · key ${shortFingerprint(key.fingerprint)}`}</span>
                        <OctantButton
                          aria-haspopup="dialog"
                          aria-label={`Remove ${key.label}'s key`}
                          disabled={busy}
                          onClick={(event) => {
                            removeKeyOpener.current = event.currentTarget;
                            setRemovingKey({
                              view,
                              keyLabel: key.label,
                              fingerprint: key.fingerprint,
                            });
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Remove key…
                        </OctantButton>
                      </div>
                    ))}
                <div className="host-settings__controls">
                  {administration === undefined ? null : (
                    <>
                      <OctantButton
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            const ticket = await send({
                              kind: "issue-ticket",
                              grantId: view.grant.grantId,
                            });
                            if (ticket.kind !== "ticket") return refusal(ticket);
                            setOneTime({
                              grantId: view.grant.grantId,
                              grantName: view.grant.name,
                              connectionCode: ticket.connectionCode,
                            });
                            return undefined;
                          })
                        }
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        New connection code
                      </OctantButton>
                      <OctantButton
                        disabled={busy}
                        onClick={() => void makeSignInCode(view.grant.grantId, view.grant.name)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Sign in an app
                      </OctantButton>
                      {view.grant.scope.direct ? (
                        <OctantButton
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              const direct = await send({
                                kind: "rotate-direct-key",
                                grantId: view.grant.grantId,
                              });
                              if (direct.kind !== "direct-key") return refusal(direct);
                              setOneTime({
                                grantId: view.grant.grantId,
                                grantName: view.grant.name,
                                directKey: { key: direct.key, endpoint: direct.endpoint },
                              });
                              return undefined;
                            })
                          }
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          {view.directKey ? "Rotate direct key" : "Make direct key"}
                        </OctantButton>
                      ) : null}
                      <OctantButton
                        disabled={busy || editing !== undefined}
                        onClick={(event) => {
                          grantOpener.current = event.currentTarget;
                          setEditing(view);
                        }}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Change…
                      </OctantButton>
                    </>
                  )}
                  <OctantButton
                    aria-haspopup="dialog"
                    aria-label={`Revoke ${view.grant.name}`}
                    disabled={busy}
                    onClick={(event) => {
                      revokeOpener.current = event.currentTarget;
                      setStopTurns(false);
                      setRevoking(view);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Revoke…
                  </OctantButton>
                </div>
              </div>
            )}
          </SettingRow>
        ))}
        <SettingRow
          description={
            administration === undefined
              ? "Agents on other computers on your network that may start work here."
              : "Let an agent on another computer on your network start and follow work here, within what you choose."
          }
          more={
            administration === undefined
              ? "You can revoke one from this device; make or change a grant on the computer running Octant."
              : "It can be a bot or a coding tool. Its approvals wait for you, and it gets Full access only when you choose it for the grant."
          }
          label="Agents on other computers"
          scope="app"
          settingId="agent-access"
        >
          {administration === undefined ? null : (
            <div className="host-settings__controls">
              <OctantButton
                disabled={busy || editing !== undefined}
                onClick={(event) => {
                  grantOpener.current = event.currentTarget;
                  setOneTime(undefined);
                  setEditing("new");
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                New agent grant…
              </OctantButton>
            </div>
          )}
        </SettingRow>
        {oneTime === undefined ||
        (oneTime.connectionCode === undefined && oneTime.directKey === undefined) ? null : (
          <SettingRow
            description={
              oneTime.connectionCode === undefined
                ? "Shown once; copy this direct key now."
                : "Shown once; the code works for five minutes, then confirm the key it sends below."
            }
            label={`Connect ${oneTime.grantName}`}
            scope="app"
            settingId="agent-access-code"
          >
            <OneTimeCredentials
              busy={busy}
              oneTime={oneTime}
              onDone={() => setOneTime(undefined)}
              {...(administration === undefined
                ? {}
                : { onSignIn: () => void makeSignInCode(oneTime.grantId, oneTime.grantName) })}
            />
          </SettingRow>
        )}
        {signInCode === undefined ? null : (
          <SettingRow
            description="Type it on the app's sign-in page, where it works once."
            label={`Sign in an app to ${signInCode.grantName}`}
            scope="app"
            settingId="agent-access-sign-in-code"
          >
            <SignInCodePanel
              endpoints={endpoints}
              onDone={() => setSignInCode(undefined)}
              shown={signInCode}
            />
          </SettingRow>
        )}
        {/* The group's last row: a card of its own for one button read as a
            second section without a heading. */}
        {administration === undefined ? null : (
          <SettingRow
            description="Copy the setup for the app an agent runs in."
            label="Connect an app"
            scope="app"
            settingId="agent-access-connect-an-app"
          >
            <OctantButton
              onClick={() => setConnecting(true)}
              ref={connectOpener}
              size="sm"
              type="button"
              variant="secondary"
            >
              Set up an app…
            </OctantButton>
          </SettingRow>
        )}
      </div>
      {administration === undefined ? null : (
        <OctantDialog
          className="settings-form-dialog"
          describedBy={`${connectTitleId}-description`}
          label="Connect an app"
          labelledBy={connectTitleId}
          onClose={() => setConnecting(false)}
          open={connecting}
          restoreFocus={connectOpener}
        >
          <OctantDialogHeader
            description="Pick your app and copy its setup."
            descriptionId={`${connectTitleId}-description`}
            title="Connect an app"
            titleId={connectTitleId}
          />
          <ConnectAnApp endpoints={endpoints} listenerOff={listenerOff} />
          <OctantDialogFooter>
            <OctantButton onClick={() => setConnecting(false)} type="button">
              Done
            </OctantButton>
          </OctantDialogFooter>
        </OctantDialog>
      )}
      {editing === undefined ? null : (
        <GrantForm
          busy={busy}
          initial={editing === "new" ? undefined : editing}
          onCancel={() => setEditing(undefined)}
          onSave={(draft) => void save(draft)}
          projectNames={props.projectNames}
          restoreFocus={grantOpener}
        />
      )}
      <OctantDialogPresence>
        {revoking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Revoke grant"
            details={
              canStopTurns ? (
                <label className="host-settings__controls">
                  <OctantCheckbox
                    checked={stopTurns}
                    onChange={(event) => setStopTurns(event.currentTarget.checked)}
                  />
                  Also stop its running turns
                </label>
              ) : undefined
            }
            destructive
            onCancel={() => setRevoking(undefined)}
            onConfirm={() => void revoke(revoking)}
            restoreFocus={revokeOpener}
            title={`Revoke ${revoking.grant.name}?`}
          >
            {canStopTurns
              ? "Its keys stop working at once and its open connections end. The threads it started stay yours, and turns already running keep running unless you stop them."
              : "Its keys stop working at once and its open connections end. The threads it started stay yours, and turns already running keep running: this device is Read only, so stop them from a device that can."}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {removingKey === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Remove key"
            destructive
            onCancel={() => setRemovingKey(undefined)}
            onConfirm={() => {
              const target = removingKey;
              setRemovingKey(undefined);
              void act(async () =>
                refusal(
                  await send({
                    kind: "remove-key",
                    grantId: target.view.grant.grantId,
                    fingerprint: target.fingerprint,
                  }),
                ),
              );
            }}
            restoreFocus={removeKeyOpener}
            title={`Remove ${removingKey.keyLabel}'s key?`}
          >
            <p>
              This key ({shortFingerprint(removingKey.fingerprint)}) stops working immediately and
              its agent will need a new connection code to reconnect.
            </p>
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {message === undefined ? null : (
        <SettingsState kind={message.kind}>{message.text}</SettingsState>
      )}
    </SettingsSection>
  );
}

interface GrantDraft {
  readonly name: string;
  readonly scope: AgentGrantScope;
  readonly days: number;
}

function GrantForm(props: {
  readonly initial: AgentGrantView | undefined;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly busy: boolean;
  readonly onSave: (draft: GrantDraft) => void;
  readonly onCancel: () => void;
  readonly restoreFocus: RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const scope = props.initial?.grant.scope;
  const [name, setName] = useState(props.initial?.grant.name ?? "");
  const [projects, setProjects] = useState<ReadonlyArray<string>>(
    scope?.projects.map(String) ?? [],
  );
  const [modes, setModes] = useState<ReadonlyArray<AgentGrantMode>>(
    scope?.modes ?? [THREAD_ROUTE.checkout, THREAD_ROUTE.folder],
  );
  const [level, setLevel] = useState<AgentGrantLevel>(scope?.highestLevel ?? "ask-first");
  // A grant reaches several Projects, so its Full access is this machine's
  // choice: the warning is the one the machine's own default shows, once.
  const fullAccessWarning = useFullAccessWarning("machine");
  const [threads, setThreads] = useState<"own" | "project">(scope?.threads ?? "own");
  // A grant may have been made with any subset of tools. Editing its name or
  // visibility must never restore tools omitted by the original grant.
  const initialTools = scope?.tools ?? DEFAULT_AGENT_TOOLS;
  const initiallyReadOnly = isReadOnlyAgentGrant(initialTools);
  const [tools, setTools] = useState<readonly AgentGrantTool[]>(initialTools);
  const [readOnly, setReadOnly] = useState(initiallyReadOnly);
  const grantedTools = readOnly
    ? tools.filter((tool) => READ_ONLY_AGENT_TOOLS.includes(tool))
    : tools;
  const [direct, setDirect] = useState(scope?.direct ?? false);
  const [days, setDays] = useState("30");
  const [daysLeft, setDaysLeft] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const toggle = <T,>(values: ReadonlyArray<T>, value: T, on: boolean): ReadonlyArray<T> =>
    on
      ? [...values.filter((entry) => entry !== value), value]
      : values.filter((entry) => entry !== value);
  const needsProject = modes.some((mode) => mode !== THREAD_ROUTE.text);
  const dayCount = Number(days);
  const daysValid = Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= 90;
  // A typed number of days that cannot be one is said under its field: at
  // once for a character a number never holds, otherwise once the person
  // leaves the field, and gone as soon as it is a number Octant takes.
  const daysProblem =
    props.initial !== undefined || daysValid || (!daysLeft && /^\d*$/.test(days.trim()))
      ? undefined
      : "Enter a whole number of days from 1 to 90.";
  // Why Make grant waits, in one line at the footer's leading edge.
  const heldReason =
    name.trim().length === 0
      ? "Add a name for this grant."
      : modes.length === 0
        ? "Choose a thread scope."
        : needsProject && projects.length === 0
          ? "Choose a Project for general or folder threads."
          : grantedTools.length === 0
            ? "This grant has no reading tools. Make a new read-only grant."
            : props.initial === undefined && !daysValid
              ? "Fix the number of days."
              : undefined;
  const valid = heldReason === undefined;
  const title =
    props.initial === undefined ? "New agent grant" : `Change ${props.initial.grant.name}`;

  return (
    // On the shared dialog frame, 560px wide for a form, so its fields stand
    // in two columns and the whole grant shows without scrolling at a desktop
    // size. At 420px one column ran past the 640px cap and scrolled.
    <OctantDialog
      className="settings-form-dialog agent-grant-dialog"
      describedBy={descriptionId}
      label={title}
      labelledBy={titleId}
      onClose={() => {
        if (!props.busy) props.onCancel();
      }}
      open
      restoreFocus={props.restoreFocus}
    >
      <form
        aria-labelledby={titleId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) {
            setDaysLeft(true);
            return;
          }
          props.onSave({
            name: name.trim(),
            days: dayCount,
            scope: {
              projects: projects.map((projectId) => decodeProjectId(projectId)),
              modes,
              highestLevel: readOnly && !initiallyReadOnly ? "ask-first" : level,
              threads,
              tools: grantedTools,
              ...(scope?.models === undefined ? {} : { models: scope.models }),
              limits: scope?.limits ?? DEFAULT_AGENT_GRANT_LIMITS,
              direct,
            },
          });
        }}
      >
        <OctantDialogHeader
          description="What an agent on another computer may do here. Its approvals wait for you."
          descriptionId={descriptionId}
          title={title}
          titleId={titleId}
        />
        <OctantFieldGroup className="settings-form-dialog__fields agent-grant-form">
          <div className="agent-grant-form__pair">
            <OctantField>
              <OctantFieldLabel htmlFor={`${id}-name`}>Name</OctantFieldLabel>
              <OctantInput
                id={`${id}-name`}
                onChange={(event) => setName(event.target.value)}
                placeholder="For example, Home bot"
                value={name}
              />
            </OctantField>
            {props.initial === undefined ? (
              <OctantField>
                <OctantFieldLabel htmlFor={`${id}-days`}>
                  Days until it ends (at most 90)
                </OctantFieldLabel>
                <OctantInput
                  {...(daysProblem === undefined
                    ? {}
                    : { "aria-describedby": `${id}-days-error`, "aria-invalid": true })}
                  id={`${id}-days`}
                  inputMode="numeric"
                  onBlur={() => setDaysLeft(true)}
                  onChange={(event) => setDays(event.target.value)}
                  value={days}
                />
                {daysProblem === undefined ? null : (
                  <OctantFieldError id={`${id}-days-error`}>{daysProblem}</OctantFieldError>
                )}
              </OctantField>
            ) : null}
          </div>
          <div className="agent-grant-form__pair">
            <fieldset className="settings-form-dialog__choices">
              <legend>Projects it may work in</legend>
              {[...props.projectNames].map(([projectId, projectName]) => (
                <label className="host-settings__controls" key={projectId}>
                  <OctantCheckbox
                    checked={projects.includes(projectId)}
                    onChange={(event) =>
                      setProjects(toggle(projects, projectId, event.currentTarget.checked))
                    }
                  />
                  {projectName}
                </label>
              ))}
            </fieldset>
            <fieldset className="settings-form-dialog__choices">
              <legend>Thread scopes</legend>
              {AGENT_GRANT_MODES.map((mode) => (
                <label className="host-settings__controls" key={mode}>
                  <OctantCheckbox
                    checked={modes.includes(mode)}
                    onChange={(event) => setModes(toggle(modes, mode, event.currentTarget.checked))}
                  />
                  {THREAD_SCOPE_LABELS[mode]}
                </label>
              ))}
            </fieldset>
          </div>
          <label className="host-settings__controls">
            <OctantCheckbox
              checked={readOnly}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                if (!checked && initiallyReadOnly && isReadOnlyAgentGrant(tools)) {
                  setTools([...tools, "start_work", "send_message", "stop_turn"]);
                  setLevel("ask-first");
                }
                setReadOnly(checked);
              }}
            />
            Read only
          </label>
          <div className="agent-grant-form__pair">
            {readOnly ? (
              <p className="oct-meta">
                {threads === "own"
                  ? "To follow existing work, choose Every thread in its Projects."
                  : "The agent can follow work, but cannot start or change it."}
              </p>
            ) : (
              <OctantField>
                <OctantFieldLabel htmlFor={`${id}-level`}>Highest access level</OctantFieldLabel>
                <OctantSelectField
                  id={`${id}-level`}
                  onValueChange={(value) => {
                    const next = AGENT_GRANT_LEVELS.find((entry) => entry === value);
                    if (next !== undefined) fullAccessWarning.guard(next, () => setLevel(next));
                  }}
                  options={AGENT_GRANT_LEVELS.map((entry) => ({
                    id: entry,
                    label: accessLevelName(entry),
                  }))}
                  value={level}
                />
              </OctantField>
            )}
            <OctantField>
              <OctantFieldLabel htmlFor={`${id}-threads`}>
                {readOnly ? "Threads it may read" : "Threads it may read and continue"}
              </OctantFieldLabel>
              <OctantSelectField
                id={`${id}-threads`}
                onValueChange={(value) => setThreads(value === "project" ? "project" : "own")}
                options={[
                  { id: "own", label: "Only threads it started" },
                  { id: "project", label: "Every thread in its Projects" },
                ]}
                value={threads}
              />
            </OctantField>
          </div>
          {fullAccessWarning.dialog}
          <fieldset className="settings-form-dialog__choices">
            <legend>It may also</legend>
            {readOnly
              ? null
              : AGENT_GRANT_OPT_IN_TOOLS.map((tool) => (
                  <label className="host-settings__controls" key={tool}>
                    <OctantCheckbox
                      checked={tools.includes(tool)}
                      onChange={(event) =>
                        setTools(toggle(tools, tool, event.currentTarget.checked))
                      }
                    />
                    {OPT_IN_TOOL_LABELS[tool]}
                  </label>
                ))}
            <label className="host-settings__controls">
              <OctantCheckbox
                checked={direct}
                onChange={(event) => setDirect(event.currentTarget.checked)}
              />
              Also allow a direct key, for clients that can only reach a web address
            </label>
          </fieldset>
          <span aria-hidden="true" className="agent-grant-form__more" />
        </OctantFieldGroup>
        <OctantDialogFooter {...(valid ? {} : { reason: heldReason, reasonId: `${id}-reason` })}>
          <OctantButton
            disabled={props.busy}
            onClick={props.onCancel}
            type="button"
            variant="secondary"
          >
            Cancel
          </OctantButton>
          <OctantButton
            {...(valid ? {} : { "aria-describedby": `${id}-reason` })}
            disabled={props.busy || !valid}
            type="submit"
          >
            {props.initial === undefined ? "Make grant" : "Save"}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}

function OneTimeCredentials(props: {
  readonly oneTime: OneTime;
  readonly busy: boolean;
  readonly onDone: () => void;
  readonly onSignIn?: () => void;
}) {
  const id = useId();
  const [copiedField, setCopiedField] = useState<"code" | "direct">();
  const { connectionCode, directKey } = props.oneTime;
  const checkoutThreadCommand =
    connectionCode === undefined ? undefined : `octant agent-access join ${connectionCode}`;
  const directText =
    directKey === undefined
      ? undefined
      : `${directKey.endpoint}\nAuthorization: Bearer ${directKey.key}`;
  if (checkoutThreadCommand === undefined && directText === undefined) return null;
  const copyText = (field: "code" | "direct", value: string) => {
    void navigator.clipboard
      ?.writeText(value)
      .then(() => setCopiedField(field))
      .catch(() => undefined);
  };
  return (
    <div className="settings-panel__stack">
      {checkoutThreadCommand === undefined ? null : (
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-code`}>
            On the agent's computer, run this within five minutes
          </OctantFieldLabel>
          <OctantTextarea
            id={`${id}-code`}
            readOnly
            rows={3}
            spellCheck={false}
            value={checkoutThreadCommand}
          />
          <div className="host-settings__controls">
            <OctantButton
              onClick={() => copyText("code", checkoutThreadCommand)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {copiedField === "code" ? "Copied command" : "Copy command"}
            </OctantButton>
          </div>
        </OctantField>
      )}
      {directText === undefined ? null : (
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-direct`}>
            Direct key and address. Copy it now; Octant keeps only a fingerprint of it.
          </OctantFieldLabel>
          <OctantTextarea
            id={`${id}-direct`}
            readOnly
            rows={3}
            spellCheck={false}
            value={directText}
          />
          <div className="host-settings__controls">
            <OctantButton
              onClick={() => copyText("direct", directText)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {copiedField === "direct" ? "Copied direct key" : "Copy direct key"}
            </OctantButton>
          </div>
        </OctantField>
      )}
      <div className="host-settings__controls">
        {props.onSignIn === undefined ? null : (
          <OctantButton
            disabled={props.busy}
            onClick={props.onSignIn}
            size="sm"
            type="button"
            variant="secondary"
          >
            Sign in an app
          </OctantButton>
        )}
        <OctantButton onClick={props.onDone} size="sm" type="button" variant="secondary">
          Done
        </OctantButton>
      </div>
    </div>
  );
}

function grantSummary(view: AgentGrantView, projectNames: ReadonlyMap<string, string>): string {
  const { grant } = view;
  const projects = grant.scope.projects.map(
    (projectId) => projectNames.get(String(projectId)) ?? "a removed Project",
  );
  const connections = [
    grant.keys.length === 0
      ? undefined
      : `${String(grant.keys.length)} ${grant.keys.length === 1 ? "key" : "keys"}`,
    view.directKey ? "direct key" : undefined,
  ].filter((entry) => entry !== undefined);
  const lastUse =
    view.lastUsedAt === undefined
      ? "never used"
      : `last used ${new Date(view.lastUsedAt).toLocaleString()} ${LAST_SOURCE_LABELS[view.lastSourceClass ?? "lan-private"]}`;
  return [
    `${grant.scope.modes.map((mode) => THREAD_SCOPE_LABELS[mode]).join(", ")}${projects.length === 0 ? "" : ` in ${projects.join(", ")}`}`,
    isReadOnlyAgentGrant(grant.scope.tools)
      ? "read only"
      : `up to ${accessLevelName(grant.scope.highestLevel)}`,
    grant.scope.threads === "own" ? "only its own threads" : "every thread in its Projects",
    grant.state === "revoked"
      ? undefined
      : connections.length === 0
        ? "no key yet"
        : connections.join(" and "),
    lastUse,
    `${String(view.threadsStarted)} ${view.threadsStarted === 1 ? "thread" : "threads"} started`,
    `${String(view.turnsToday)} ${view.turnsToday === 1 ? "turn" : "turns"} today`,
    grant.state === "active" ? `ends ${new Date(grant.expiresAt).toLocaleDateString()}` : undefined,
  ]
    .filter((entry) => entry !== undefined)
    .join(" · ");
}

function shortFingerprint(fingerprint: string): string {
  return fingerprint.slice(0, 16);
}

import {
  COMPUTER_LINK_INACTIVITY_DAYS,
  decodeComputerLinkInventory,
  decodeUtcTimestamp,
  type ComputerEndpoint,
  type ComputerLinkAccess,
  type ComputerLinkCommand,
  type ComputerLinkInventory,
} from "@octant/contracts";
import {
  classifyMachineConnectionPath,
  isAutoApplyKind,
  machineConnectionPathLabel,
  type MachineConnectionNode,
} from "@octant/domain";
import { useEffect, useId, useState, type ReactNode } from "react";
import { failureMessage } from "../lib/failureMessage";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { ComputerThreadPreview } from "./ComputerThreadPreview";
import {
  ComputerPullRequestSharing,
  narrowSharing,
  SharedPullRequest,
} from "./ComputerPullRequestSharing";
import { useHostFederationStack, type HostFederationStack } from "./useHostFederationLifecycle";

type LinkComputer = Pick<MachineConnectionNode, "kind" | "id" | "displayName">;
interface ReviewProps {
  readonly renderMove?: (fields: ReactNode, submit?: () => void, saving?: boolean) => ReactNode;
  readonly onMovesEnabled?: (() => void) | undefined;
  readonly from: LinkComputer;
  readonly to: LinkComputer;
  readonly hub?: HubAdministrationBridge | undefined;
  readonly onChanged?: () => void;
}

type ReviewedComputer = ComputerLinkInventory & { readonly endpoint: ComputerEndpoint };
type SavedLink = ComputerLinkInventory["links"][number];
const inspectRoutes = { kind: "inspect", includeRoutes: true, includeRouteStatus: true } as const;

async function request(
  stack: HostFederationStack | undefined,
  hub: HubAdministrationBridge | undefined,
  node: LinkComputer,
  command: ComputerLinkCommand,
): Promise<unknown> {
  let reply;
  if (node.kind === "this-computer") {
    if (!hub) throw new Error("Open this computer’s desktop app to manage links.");
    reply = await hub.hubAdministrationRequest("computer-links", command);
  } else {
    const remote = stack?.transports.remoteTransportFor(node.id);
    if (!remote) throw new Error("Reconnect to " + node.displayName + " to review this link.");
    const response = await remote.authenticatedFetch({
      method: "POST",
      path: "/api/remote/devices/computer-links",
      body: JSON.stringify(command),
      headers: { "content-type": "application/json" },
    });
    reply = {
      status: response.status,
      body:
        response.status === 400 && command.kind === "inspect" && command.includeRoutes
          ? undefined
          : ((await response.json()) as unknown),
    };
  }
  if (reply.status === 400 && command.kind === "inspect" && command.includeRoutes) {
    return request(
      stack,
      hub,
      node,
      command.includeRouteStatus ? { kind: "inspect", includeRoutes: true } : { kind: "inspect" },
    );
  }
  const body = reply.body;
  if (
    reply.status !== 200 ||
    ((command.kind === "approve" ||
      command.kind === "revoke" ||
      command.kind === "order-routes" ||
      command.kind === "ssh-route") &&
      !(body && typeof body === "object" && "status" in body && body.status === "saved"))
  ) {
    const reason =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Check owner access and remote access.";
    throw new Error(node.displayName + " · " + reason);
  }
  return body;
}

const routeStates = {
  "last-used": "Last used",
  unreachable: "Last attempt failed",
  standby: "Standby",
  untried: "Not tried yet",
};

function LinkRoutes({
  node,
  from,
  link,
  hub,
  disabled,
  onChanged,
}: {
  readonly node: LinkComputer;
  readonly from: string;
  readonly link: SavedLink;
  readonly hub: HubAdministrationBridge | undefined;
  readonly disabled: boolean;
  readonly onChanged?: (() => void) | undefined;
}) {
  const stack = useHostFederationStack();
  const [updated, setUpdated] = useState<SavedLink["routing"]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!link.access || !link.routing) return null;
  const { paths, manual, version, ssh } =
    updated && updated.version >= link.routing.version ? updated : link.routing;
  if (paths.length < 2 && !ssh) return null;
  const label = "Routes from " + from + " to " + link.peer.name;
  async function refresh(order?: readonly string[] | null | "ssh") {
    setBusy(true);
    setMessage("");
    try {
      if (order !== undefined)
        await request(
          stack,
          hub,
          node,
          order === "ssh"
            ? {
                kind: "ssh-route",
                id: link.peer.id,
                expectedVersion: link.version,
                expectedOrderVersion: version,
                binding: ssh?.enabled ? null : (ssh?.binding ?? null),
              }
            : {
                kind: "order-routes",
                id: link.peer.id,
                expectedVersion: link.version,
                expectedOrderVersion: version,
                order,
              },
        );
    } catch (error) {
      setMessage(failureMessage(error, "Couldn’t change the route order."));
    }
    // Read back this direction even on a conflict. Never replace a pending
    // access review with whichever permissions are now on the other host.
    try {
      const inventory = decodeComputerLinkInventory(await request(stack, hub, node, inspectRoutes));
      const current = inventory.links.find((item) => item.peer.id === link.peer.id);
      if (
        !current?.access ||
        current.version !== link.version ||
        !current.routing ||
        (node.kind === "remote" && String(inventory.endpoint?.id) !== node.id)
      )
        throw new Error("The link changed. Review it again.");
      setUpdated(current.routing);
    } catch (error) {
      setMessage(
        (earlier) =>
          earlier ||
          failureMessage(error, "Couldn’t confirm the route order. Review the link again."),
      );
    } finally {
      setBusy(false);
      if (order !== undefined) onChanged?.();
    }
  }
  function move(origin: string, index: number) {
    const order = paths.map((path) => path.origin).filter((item) => item !== origin);
    order.splice(index, 0, origin);
    void refresh(order);
  }
  return (
    <OctantCollapsible
      summary={label}
      summaryClassName="connections-map__node-meta"
      onToggle={(event) => {
        if (event.currentTarget.open && !busy) void refresh();
      }}
    >
      <div className="host-settings__controls">
        <strong>{manual ? "Manual order" : "Automatic · LAN first"}</strong>
        {node.kind === "this-computer" && ssh && (
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled || busy || (!ssh.enabled && !ssh.binding)}
            onClick={() => void refresh("ssh")}
          >
            {ssh.enabled ? "Stop using SSH" : "Verify and use SSH via " + ssh.name}
          </OctantButton>
        )}
        {manual && (
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled || busy}
            onClick={() => void refresh(null)}
          >
            Use automatic order
          </OctantButton>
        )}
      </div>
      <span className="connections-map__node-meta">
        {ssh &&
          !ssh.enabled &&
          "Octant uses the saved SSH sign-in if the private addresses are unreachable. "}
        {ssh?.enabled && !ssh.name && "The saved SSH connection changed or is unavailable. "}
        Changes apply to the next connection. Access stays the same.
      </span>
      <ol className="host-settings__routes" aria-label={label} aria-busy={busy}>
        {paths.map(({ origin, state }, index) => (
          <li key={origin}>
            <span>
              {index + 1}.{" "}
              {origin === "SSH"
                ? "SSH"
                : machineConnectionPathLabel(classifyMachineConnectionPath(origin))}{" "}
              · {routeStates[state]}
              <br />
              {origin === "SSH" ? ssh?.name || link.peer.name : origin}
            </span>
            <div className="host-settings__controls">
              <OctantIconButton
                type="button"
                label={"Move " + origin + " up"}
                disabled={disabled || busy || index === 0}
                onClick={() => move(origin, index - 1)}
              >
                <ArrowUp size={16} />
              </OctantIconButton>
              <OctantIconButton
                type="button"
                label={"Move " + origin + " down"}
                disabled={disabled || busy || index === paths.length - 1}
                onClick={() => move(origin, index + 1)}
              >
                <ArrowDown size={16} />
              </OctantIconButton>
            </div>
          </li>
        ))}
      </ol>
      {message && <span role="status">{message}</span>}
    </OctantCollapsible>
  );
}

function editing(
  computer: ReviewedComputer,
  peer: ComputerEndpoint,
  initial: ComputerLinkAccess["incoming"],
): ComputerLinkAccess {
  const existing = computer.links.find((link) => link.peer.id === peer.id);
  if (existing?.access?.autoApplySetup) {
    return {
      ...existing.access,
      autoApplySetup: existing.access.autoApplySetup.filter(isAutoApplyKind),
    };
  }
  return (
    existing?.access ?? {
      incoming: initial,
      outgoing: false,
      sendMoves: false,
      receiveMoves: false,
      projects: "all",
    }
  );
}

function inactivityLabel(days: number) {
  return days === 1 ? "1 day without use" : days + " days without use";
}

const inactivityOptions = [
  { id: "never", label: "No inactivity limit" },
  ...COMPUTER_LINK_INACTIVITY_DAYS.map((days) => ({
    id: String(days),
    label: inactivityLabel(days),
  })),
];

function LinkLevel({
  id,
  from,
  to,
  access,
  onChange,
}: {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly access: ComputerLinkAccess;
  readonly onChange: (value: ComputerLinkAccess) => void;
}) {
  const path = from + " → " + to;
  return (
    <div className="connections-map__plan-row">
      <span className="connections-map__plan-pair">{path}</span>
      <OctantSelectField
        id={id}
        aria-label={"Access from " + from + " to " + to}
        value={access.incoming}
        options={[
          { id: "off", label: "Thread reads and actions off" },
          { id: "view", label: "View only" },
          { id: "ask", label: "Work with approval" },
          { id: "full", label: "Full access" },
        ]}
        onValueChange={(value) => {
          if (value === "off" || value === "view" || value === "ask" || value === "full")
            onChange({
              ...access,
              incoming: value,
              receiveMoves: access.receiveMoves,
            });
        }}
      />
    </div>
  );
}

function AccessFields({
  local,
  computer,
  partner,
  access,
  peerAccess,
  onPairChange,
  onChange,
}: {
  readonly local: boolean;
  readonly computer: ReviewedComputer;
  readonly partner: ReviewedComputer;
  readonly access: ComputerLinkAccess;
  readonly peerAccess: ComputerLinkAccess;
  readonly onPairChange: (offering: ComputerLinkAccess, using: ComputerLinkAccess) => void;
  readonly onChange: (value: ComputerLinkAccess) => void;
}) {
  const id = useId();
  const peer = partner.endpoint;
  const { projects, incoming, expiresAt, inactivityDays, movePhone } = access;
  const { movePhone: _, ...withoutPhone } = access;
  const { sendCheckpoints: _send, ...withoutSending } = access;
  const { receiveCheckpoints: _receive, ...withoutKeeping } = access;
  const canSend = peerAccess.receiveMoves && incoming !== "off";
  const canKeep =
    access.receiveMoves && (peerAccess.incoming !== "off" || peerAccess.receiveMoves) && !movePhone;
  const saved = computer.links.find((item) => item.peer.id === peer.id);

  const wakeLabel = "Automation reminders from " + computer.endpoint.name + " to " + peer.name;
  const wakeMismatch = access.offerWake !== peerAccess.useWake;
  const pushLabel = "Phone notifications from " + peer.name + " via " + computer.endpoint.name;
  const pushMismatch = access.offerPush !== peerAccess.usePush;
  const otherSender = partner.links.find(
    (link) => link.peer.id !== computer.endpoint.id && link.access?.usePush,
  )?.peer;
  return (
    <div className="connections-map__list-copy">
      <LinkLevel
        id={id}
        from={peer.name}
        to={computer.endpoint.name}
        access={access}
        onChange={onChange}
      />
      {incoming !== "off" && (
        <div className="connections-map__actions">
          <label className="connections-map__node-select">
            <OctantCheckbox
              checked={projects === "all"}
              onChange={(event) =>
                onChange({
                  ...withoutPhone,
                  projects: event.target.checked ? "all" : [],
                  receiveMoves: false,
                })
              }
            />
            All projects on {computer.endpoint.name}
          </label>
          {projects !== "all" &&
            computer.projects.map((project) => (
              <label key={project.id} className="connections-map__node-select">
                <OctantCheckbox
                  checked={projects.includes(project.id)}
                  onChange={(event) =>
                    onChange({
                      ...access,
                      projects: event.target.checked
                        ? [...projects, project.id]
                        : projects.filter((item) => item !== project.id),
                    })
                  }
                />
                {project.name}
              </label>
            ))}
        </div>
      )}
      <label className="connections-map__node-select">
        <OctantCheckbox
          checked={access.offerUsage === true && peerAccess.useUsage === true}
          onChange={(event) => {
            const share = event.target.checked;
            onPairChange({ ...access, offerUsage: share }, { ...peerAccess, useUsage: share });
          }}
        />
        Share plan limits from {computer.endpoint.name} with {peer.name}
      </label>
      {Boolean(access.offerUsage) !== Boolean(peerAccess.useUsage) && (
        <span className="connections-map__node-meta">
          Plan limits need approval on both computers.
        </span>
      )}
      <label className="connections-map__actions">
        {wakeLabel}
        <OctantSelectField
          aria-label={wakeLabel}
          value={wakeMismatch ? "different" : (access.offerWake ?? "off")}
          options={[
            ...(wakeMismatch
              ? [{ id: "different", label: "Different choices", disabled: true }]
              : []),
            { id: "off", label: "Off" },
            { id: "nudge", label: "Send a reminder" },
            { id: "lan", label: "Wake on LAN and remind" },
          ]}
          onValueChange={(value) => {
            if (value === "off") {
              const { offerWake: _offer, ...sender } = access;
              const { useWake: _use, ...owner } = peerAccess;
              onPairChange(sender, owner);
            } else if (value === "nudge" || value === "lan") {
              onPairChange({ ...access, offerWake: value }, { ...peerAccess, useWake: value });
            }
          }}
        />
      </label>
      {wakeMismatch ? (
        <span className="connections-map__node-meta">
          Both computers must agree. Choose a setting to update both.
        </span>
      ) : access.offerWake ? (
        <span className="connections-map__node-meta">
          {peer.name} shares its next run times with {computer.endpoint.name}. A reminder only
          prompts {peer.name} to check for due routines.
          {access.offerWake === "lan" && (
            <>
              {" "}
              Both computers should be on the same local network. {peer.name} also shares its active
              LAN hardware address when available.
            </>
          )}
        </span>
      ) : null}
      <label className="connections-map__actions">
        {pushLabel}
        <OctantSelectField
          aria-label={pushLabel}
          value={pushMismatch ? "different" : access.offerPush ? "send" : "off"}
          disabled={!!otherSender && !pushMismatch}
          options={[
            ...(pushMismatch
              ? [{ id: "different", label: "Different choices", disabled: true }]
              : []),
            { id: "off", label: "Off" },
            { id: "send", label: "Send via " + computer.endpoint.name, disabled: !!otherSender },
          ]}
          onValueChange={(value) => {
            if (value === "off") {
              const { offerPush: _offer, ...sender } = access;
              const { usePush: _use, ...owner } = peerAccess;
              onPairChange(sender, owner);
            } else if (value === "send" && !otherSender) {
              onPairChange({ ...access, offerPush: true }, { ...peerAccess, usePush: true });
            }
          }}
        />
      </label>
      {otherSender ? (
        <span className="connections-map__node-meta">
          {peer.name} already uses {otherSender.name} for phone notifications. Turn that off first
          to switch senders.
        </span>
      ) : pushMismatch ? (
        <span className="connections-map__node-meta">
          Phone notifications need approval on both computers. Choose a setting to update both.
        </span>
      ) : access.offerPush ? (
        <span className="connections-map__node-meta">
          {peer.name} shares the phone token and checked notification with {computer.endpoint.name}.{" "}
          {computer.endpoint.name} sends it with its own credentials when Phone notifications is on.{" "}
          {peer.name} can send it directly only if it knows the message is unsent.
        </span>
      ) : null}
      <label className="connections-map__node-select">
        <OctantCheckbox
          checked={!!access.receiveSignIn && !!peerAccess.requestSignIn}
          onChange={(event) => {
            if (event.currentTarget.checked)
              onPairChange(
                { ...access, receiveSignIn: true },
                { ...peerAccess, requestSignIn: true },
              );
            else {
              const { receiveSignIn: _receive, ...receiver } = access;
              const { requestSignIn: _ask, ...sender } = peerAccess;
              onPairChange(receiver, sender);
            }
          }}
        />
        Allow {peer.name} to ask {computer.endpoint.name} to sign in
      </label>
      {access.receiveSignIn !== peerAccess.requestSignIn ? (
        <span className="connections-map__node-meta">
          Sign-in requests need approval on both computers.
        </span>
      ) : access.receiveSignIn ? (
        <span className="connections-map__node-meta">
          You decide on {computer.endpoint.name}. Only the outcome goes back to {peer.name}.
        </span>
      ) : null}
      <label className="connections-map__node-select">
        <OctantCheckbox
          checked={!!access.receiveSetup && !!peerAccess.offerSetup}
          onChange={(event) => {
            if (event.currentTarget.checked)
              onPairChange({ ...access, receiveSetup: true }, { ...peerAccess, offerSetup: true });
            else {
              const { receiveSetup: _receive, autoApplySetup: _auto, ...receiver } = access;
              const { offerSetup: _offer, ...sender } = peerAccess;
              onPairChange(receiver, sender);
            }
          }}
        />
        Allow {peer.name} to offer setup to {computer.endpoint.name}
      </label>
      {access.receiveSetup !== peerAccess.offerSetup ? (
        <span className="connections-map__node-meta">
          Setup offers need approval on both computers.
        </span>
      ) : access.receiveSetup ? (
        <>
          <span className="connections-map__node-meta">
            Review each offer on {computer.endpoint.name} unless you choose an automatic action.
            Endpoints and automations always ask.
          </span>
          {(
            [
              ["update-channel", "apply update channels"],
              ["agent-profile", "add agent profiles"],
            ] as const
          ).map(([kind, action]) => (
            <label key={kind} className="connections-map__node-select">
              <OctantCheckbox
                checked={access.autoApplySetup?.includes(kind) ?? false}
                onChange={(event) => {
                  const remaining = (access.autoApplySetup ?? []).filter((item) => item !== kind);
                  onChange({
                    ...access,
                    autoApplySetup: event.currentTarget.checked ? [...remaining, kind] : remaining,
                  });
                }}
              />
              Automatically {action} from {peer.name}
            </label>
          ))}
        </>
      ) : null}
      {projects === "all" && (
        <label className="connections-map__node-select">
          <OctantCheckbox
            checked={access.receiveMoves}
            onChange={(event) => onChange({ ...withoutPhone, receiveMoves: event.target.checked })}
          />
          Allow thread moves to {computer.endpoint.name}
        </label>
      )}
      {access.receiveMoves && computer.movePhones && (
        <div className="connections-map__plan-row">
          <label htmlFor={id + "-phone"}>Phone confirmation</label>
          <OctantSelectField
            id={id + "-phone"}
            aria-label={"Confirm incoming moves on " + computer.endpoint.name}
            options={[
              { id: "off", label: "Off" },
              ...computer.movePhones.map((item) => ({ id: item.id, label: item.name })),
              ...(movePhone && !computer.movePhones.some((item) => item.id === movePhone)
                ? [{ id: movePhone, label: "Phone unavailable", disabled: true }]
                : []),
            ]}
            value={movePhone ?? "off"}
            onValueChange={(value) =>
              onChange(value === "off" ? withoutPhone : { ...withoutKeeping, movePhone: value })
            }
          />
          <span className="connections-map__node-meta">
            Choose a directly paired phone with Full access. Open Threads on that phone, or Overview
            on an iPad, to approve incoming threads.
          </span>
        </div>
      )}
      {local && (
        <>
          <label className="connections-map__node-select">
            <OctantCheckbox
              checked={!!access.sendCheckpoints && canSend}
              disabled={!canSend}
              onChange={(event) =>
                onChange(
                  event.target.checked ? { ...access, sendCheckpoints: true } : withoutSending,
                )
              }
            />
            Send checkpoints to {peer.name}
          </label>
          <span className="connections-map__node-meta">
            After each turn, Octant copies eligible idle threads to {peer.name} so you can continue
            there if this computer sleeps. Nothing is billed.
            {!canSend &&
              " Allow moves to " +
                peer.name +
                " and at least View only from " +
                peer.name +
                " first."}
          </span>
          <label className="connections-map__node-select">
            <OctantCheckbox
              checked={!!access.receiveCheckpoints && canKeep}
              disabled={!canKeep}
              onChange={(event) =>
                onChange(
                  event.target.checked ? { ...access, receiveCheckpoints: true } : withoutKeeping,
                )
              }
            />
            Keep checkpoints from {peer.name}
          </label>
          <span className="connections-map__node-meta">
            {movePhone
              ? "Checkpoints are off while phone confirmation is on."
              : canKeep
                ? "Keep the latest copy for seven days. New untracked files stay on the other computer."
                : "Allow incoming moves and an outgoing link first."}
          </span>
        </>
      )}
      {access.receiveMoves && !computer.movePhones && movePhone && (
        <span className="connections-map__node-meta">
          {computer.endpoint.name} requires phone confirmation. Change it on that computer.
        </span>
      )}
      <div className="connections-map__actions">
        <span className="connections-map__node-meta">
          {computer.endpoint.name} ·{" "}
          {[computer.endpoint.origin, ...(computer.endpoint.routes ?? [])].join(" · ")} ·{" "}
          {computer.endpoint.fingerprint.slice(0, 12)}
        </span>
        <OctantSelectField
          id={id + "-expiry"}
          aria-label={"Expiry on " + computer.endpoint.name}
          value={expiresAt ? "current" : "never"}
          options={[
            ...(expiresAt
              ? [
                  {
                    id: "current",
                    label: "Until " + absoluteTimeFormatter.format(new Date(expiresAt)),
                  },
                ]
              : []),
            { id: "never", label: "No fixed expiry" },
            { id: "day", label: "24 hours" },
            { id: "week", label: "7 days" },
          ]}
          onValueChange={(value) => {
            if (value === "day" || value === "week")
              onChange({
                ...access,
                expiresAt: decodeUtcTimestamp(
                  new Date(Date.now() + (value === "day" ? 1 : 7) * 86400000).toISOString(),
                ),
              });
            if (value === "never") {
              const { expiresAt: _, ...rest } = access;
              onChange(rest);
            }
          }}
        />
        <OctantSelectField
          id={id + "-inactivity"}
          aria-label={"Inactivity limit on " + computer.endpoint.name}
          value={inactivityDays ? String(inactivityDays) : "never"}
          options={inactivityOptions}
          onValueChange={(value) => {
            const days = COMPUTER_LINK_INACTIVITY_DAYS.find((day) => String(day) === value);
            if (days !== undefined) onChange({ ...access, inactivityDays: days });
            if (value === "never") {
              const { inactivityDays: _, ...rest } = access;
              onChange(rest);
            }
          }}
        />
      </div>
      {saved?.access && (
        <span className="connections-map__node-meta">
          {saved.lastUsedAt
            ? "Last used " + absoluteTimeFormatter.format(new Date(saved.lastUsedAt))
            : "No recorded use under this approval."}
        </span>
      )}
    </div>
  );
}

/** Device removal and server-link revocation are independent. A peer need
 * not be online or even listed in the device registry to end its access. */
export function SavedComputerLinks({
  node,
  hub,
  revision,
  onChanged,
}: {
  readonly node: LinkComputer;
  readonly hub: HubAdministrationBridge;
  readonly revision: number;
  readonly onChanged: () => void;
}) {
  const [links, setLinks] = useState<ComputerLinkInventory["links"]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let closed = false;
    void request(undefined, hub, node, inspectRoutes)
      .then((body) => {
        if (!closed)
          setLinks(decodeComputerLinkInventory(body).links.filter((link) => link.access));
      })
      .catch(() => {
        if (!closed) setLinks([]);
      });
    return () => {
      closed = true;
    };
  }, [hub, node, revision]);
  async function revoke(link: ComputerLinkInventory["links"][number]) {
    setBusy(true);
    try {
      await request(undefined, hub, node, {
        kind: "revoke",
        id: link.peer.id,
        expectedVersion: link.version,
      });
      setMessage(
        link.access?.useWake === "lan"
          ? "Access revoked on this computer. If " +
              link.peer.name +
              " was offline, it may still send a scheduled wake packet."
          : "Access revoked on this computer.",
      );
    } catch (error) {
      setMessage(failureMessage(error, "Review the saved link again."));
    } finally {
      setBusy(false);
      onChanged();
    }
  }
  if (!links.length && !message) return null;
  return (
    <div className="connections-map__list-copy">
      {links.length > 0 && (
        <h3 className="connections-map__subheading">
          Links saved on this computer ({links.length})
        </h3>
      )}
      {links.map((link) => {
        const { peer, access } = link;
        if (!access) return null;
        const automatic = access.autoApplySetup?.filter(isAutoApplyKind);
        const incoming = {
          off: undefined,
          view: "Incoming · View only",
          ask: "Incoming · Work with approval",
          full: "Incoming · Full access",
        }[access.incoming];
        return (
          <div className="connections-map__plan-row" key={peer.id}>
            <div className="connections-map__list-copy">
              <span className="connections-map__plan-pair">{peer.name}</span>
              <span className="connections-map__node-meta">
                {[
                  incoming,
                  access.incoming === "off"
                    ? undefined
                    : access.projects === "all"
                      ? "All projects"
                      : access.projects.length + " selected projects",
                  access.outgoing ? "Outgoing link" : undefined,
                  access.sendMoves ? "Send moves" : undefined,
                  access.sendCheckpoints ? "Send checkpoints" : undefined,
                  access.receiveCheckpoints ? "Keep checkpoints" : undefined,
                  access.receiveMoves
                    ? access.movePhone
                      ? "Accept moves with phone confirmation"
                      : "Accept moves"
                    : undefined,
                  access.syncMemory ? "Memory sync allowed" : undefined,
                  access.offerWake === "lan"
                    ? "Send Wake on LAN and reminders"
                    : access.offerWake
                      ? "Send automation reminders"
                      : undefined,
                  access.useWake === "lan"
                    ? "Receive Wake on LAN and reminders"
                    : access.useWake
                      ? "Receive automation reminders"
                      : undefined,
                  access.offerUsage ? "Share plan limits" : undefined,
                  access.useUsage ? "Read plan limits" : undefined,
                  access.offerSetup ? "Offer setup to " + peer.name : undefined,
                  access.receiveSetup ? "Receive setup from " + peer.name : undefined,
                  automatic?.length ? "Automatically apply " + automatic.join(", ") : undefined,
                  access.requestSignIn ? "Ask " + peer.name + " to sign in" : undefined,
                  access.receiveSignIn ? "Review sign-in requests from " + peer.name : undefined,
                  access.offerPush ? "Send phone notifications for " + peer.name : undefined,
                  access.usePush ? "Use " + peer.name + " for phone notifications" : undefined,
                  access.offerPullRequests
                    ? "Offer PR " +
                      (access.offerPullRequests.level === "act" ? "read and act" : "read")
                    : undefined,
                  access.expiresAt
                    ? "Until " + absoluteTimeFormatter.format(new Date(access.expiresAt))
                    : access.inactivityDays
                      ? undefined
                      : "No expiry",
                  access.inactivityDays
                    ? "Expires after " + inactivityLabel(access.inactivityDays)
                    : undefined,
                  link.lastUsedAt
                    ? "Last used " + absoluteTimeFormatter.format(new Date(link.lastUsedAt))
                    : "No recorded use under this approval",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <LinkRoutes
                key={"routes-" + link.version}
                node={node}
                from="this computer"
                link={link}
                hub={hub}
                disabled={busy}
              />
              {access.outgoing && node.kind === "this-computer" && (
                <ComputerThreadPreview
                  key={"threads-" + link.version}
                  hub={hub}
                  peer={peer}
                  version={link.version}
                />
              )}
              {access.usePullRequests && (
                <SharedPullRequest
                  key={link.version}
                  hub={hub}
                  peer={peer}
                  version={link.version}
                  grant={access.usePullRequests}
                />
              )}
            </div>
            <OctantButton
              size="sm"
              variant="secondary"
              type="button"
              disabled={busy}
              aria-label={"Revoke " + peer.name + " on this computer"}
              onClick={() => void revoke(link)}
            >
              Revoke here
            </OctantButton>
          </div>
        );
      })}
      {message && <span role="status">{message}</span>}
    </div>
  );
}

export function ComputerLinkReview({
  from,
  to,
  hub,
  onChanged,
  onMovesEnabled,
  renderMove,
}: ReviewProps) {
  const levelId = useId();
  const moves = onMovesEnabled !== undefined;
  const stack = useHostFederationStack();
  const [review, setReview] = useState<{
    isCurrent: () => boolean;
    left: ReviewedComputer;
    right: ReviewedComputer;
    a: ComputerLinkAccess;
    b: ComputerLinkAccess;
  }>();
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [leftId, rightId] = [from.id, to.id];
  useEffect(() => {
    let closed = false;
    async function inspect(node: LinkComputer) {
      const inventory = decodeComputerLinkInventory(await request(stack, hub, node, inspectRoutes));
      const endpoint = inventory.endpoint;
      if (!endpoint) throw new Error("Enable private access on " + node.displayName + " first.");
      if (node.kind === "remote" && String(endpoint.id) !== node.id)
        throw new Error("Computer changed. Pair it again.");
      return { ...inventory, endpoint };
    }
    setFailed(false);
    setReview(undefined);
    void Promise.all([inspect(from), inspect(to)])
      .then(([left, right]) => {
        if (closed) return;
        if (left.endpoint.id === right.endpoint.id)
          throw new Error("Choose two different computers.");
        const existing =
          left.links.some((l) => l.peer.id === right.endpoint.id && l.access) ||
          right.links.some((l) => l.peer.id === left.endpoint.id && l.access);
        const target = editing(right, left.endpoint, existing || moves ? "off" : "view");
        // Older peers strictly decode the approval. Both sides must support
        // multiple addresses before the review can offer them.
        const multi = left.endpoint.routes !== undefined && right.endpoint.routes !== undefined;
        const reviewed = (computer: ReviewedComputer) => {
          if (multi) return computer;
          const { routes: _routes, ...endpoint } = computer.endpoint;
          return { ...computer, endpoint };
        };
        setReview({
          isCurrent: () => !closed,
          left: reviewed(left),
          right: reviewed(right),
          a: editing(left, right.endpoint, "off"),
          b: moves && target.projects === "all" ? { ...target, receiveMoves: true } : target,
        });
      })
      .catch((error) => {
        if (!closed) {
          setFailed(true);
          setMessage(failureMessage(error, "Could not review both computers."));
        }
      });
    return () => {
      closed = true;
    };
  }, [leftId, rightId, revision, stack, hub, moves]);
  if (!review) {
    const checking = (
      <div className="connections-map__actions">
        <span role="status">{message || "Checking both computers…"}</span>
        {failed && (
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setMessage("");
              setRevision((value) => value + 1);
            }}
          >
            Review again
          </OctantButton>
        )}
      </div>
    );
    return renderMove ? renderMove(checking) : checking;
  }
  const { left, right, a, b, isCurrent } = review;
  const first = left.links.find((link) => link.peer.id === right.endpoint.id);
  const second = right.links.find((link) => link.peer.id === left.endpoint.id);
  const canSave =
    (a.incoming !== "off" ||
      b.incoming !== "off" ||
      a.receiveMoves ||
      b.receiveMoves ||
      (a.syncMemory && b.syncMemory) ||
      (a.useWake && a.useWake === b.offerWake) ||
      (b.useWake && b.useWake === a.offerWake) ||
      (a.offerSetup && b.receiveSetup) ||
      (b.offerSetup && a.receiveSetup) ||
      (a.requestSignIn && b.receiveSignIn) ||
      (b.requestSignIn && a.receiveSignIn) ||
      (a.usePush && b.offerPush) ||
      (b.usePush && a.offerPush) ||
      (a.offerUsage && b.useUsage) ||
      (b.offerUsage && a.useUsage)) &&
    [a, b].every(
      (item) => item.incoming === "off" || item.projects === "all" || item.projects.length > 0,
    );
  async function save(revoke: boolean) {
    setSaving(true);
    setMessage("");
    let saved = "";
    try {
      for (const [node, peer, previous, own, other] of [
        [from, right.endpoint, first, a, b],
        [to, left.endpoint, second, b, a],
      ] as const) {
        if (revoke && !previous?.access) continue;
        const expectedVersion = previous?.version ?? 0;
        const { sendCheckpoints, receiveCheckpoints, ...otherAccess } = own;
        const outgoing = other.incoming !== "off" || other.receiveMoves;
        const permissions =
          node.kind === "this-computer"
            ? {
                ...otherAccess,
                ...(sendCheckpoints && own.incoming !== "off" && other.receiveMoves
                  ? { sendCheckpoints }
                  : {}),
                ...(receiveCheckpoints && outgoing && own.receiveMoves && !own.movePhone
                  ? { receiveCheckpoints }
                  : {}),
              }
            : own;
        await request(
          stack,
          hub,
          node,
          revoke
            ? { kind: "revoke", id: peer.id, expectedVersion }
            : {
                kind: "approve",
                peer,
                expectedVersion,
                access: {
                  ...permissions,
                  outgoing: renderMove && node === to ? own.outgoing : outgoing,
                  sendMoves: renderMove && node === to ? own.sendMoves : other.receiveMoves,
                },
              },
        );
        saved = node.displayName;
      }
      if (!revoke && b.receiveMoves && isCurrent()) onMovesEnabled?.();
      setMessage(revoke ? "Link revoked." : "Computers linked.");
    } catch (error) {
      setMessage(
        (saved ? "Saved on " + saved + ". " : "") +
          failureMessage(error, "Check both computers before retrying."),
      );
    } finally {
      setSaving(false);
      onChanged?.();
      setRevision((value) => value + 1);
    }
  }
  if (renderMove) {
    // Preserve existing grants and restrictions. A move is not a reason to
    // expand a Project allowlist or silently edit the reverse direction.
    const permitted = b.projects === "all" && b.receiveMoves && canSave;
    const firstLink = !first?.access && !second?.access;
    return renderMove(
      <>
        <span>
          Allow moves from {left.endpoint.name} to {right.endpoint.name} until the link expires or
          you revoke it.
        </span>
        {permitted ? (
          <>
            <span>
              For moves alone, leave reads and actions off. Additional access applies to all
              Projects on {right.endpoint.name}.
            </span>
            <fieldset className="connections-map__list-copy" disabled={saving}>
              <LinkLevel
                id={levelId}
                from={left.endpoint.name}
                to={right.endpoint.name}
                access={b}
                onChange={(value) => {
                  const [offering, using] = narrowSharing(value, a);
                  setReview({ ...review, b: offering, a: using });
                }}
              />
            </fieldset>
            {!firstLink && (
              <span>
                Check the existing link in Computers &amp; devices to change other permissions.
              </span>
            )}
            <span>Next, review what will move. No thread or files leave until you confirm.</span>
          </>
        ) : (
          <span>
            Review the Project restrictions in Computers &amp; devices before allowing moves.
          </span>
        )}
        {message && <span role="status">{message}</span>}
      </>,
      !saving && permitted ? () => void save(false) : undefined,
      saving,
    );
  }
  return (
    <div className="connections-map__list-copy">
      {moves && (
        <span className="connections-map__node-meta">
          This approves a link. You will review the thread separately before moving it.
        </span>
      )}
      {(a.inactivityDays || b.inactivityDays) && (
        <span className="connections-map__node-meta">
          Inactivity starts at approval and resets after successful use in either direction. A fixed
          expiry still applies.
        </span>
      )}
      <AccessFields
        local={to.kind === "this-computer"}
        computer={right}
        partner={left}
        access={b}
        peerAccess={a}
        onPairChange={(offering, using) => setReview({ ...review, b: offering, a: using })}
        onChange={(value) => {
          const [offering, using] = narrowSharing(value, a);
          setReview({ ...review, b: offering, a: using });
        }}
      />
      <ComputerPullRequestSharing
        key={JSON.stringify([right.endpoint.id, b.projects, b.incoming])}
        from={left.endpoint.name}
        to={right.endpoint.name}
        projects={right.projects}
        offering={b}
        using={a}
        lookup={(projectId) => request(stack, hub, to, { kind: "pull-request-scope", projectId })}
        onChange={(offering, using) => setReview({ ...review, b: offering, a: using })}
      />
      {first && (
        <LinkRoutes
          node={from}
          from={left.endpoint.name}
          link={first}
          hub={hub}
          disabled={saving}
          onChanged={onChanged}
        />
      )}
      <AccessFields
        local={from.kind === "this-computer"}
        computer={left}
        partner={right}
        access={a}
        peerAccess={b}
        onPairChange={(offering, using) => setReview({ ...review, a: offering, b: using })}
        onChange={(value) => {
          const [offering, using] = narrowSharing(value, b);
          setReview({ ...review, a: offering, b: using });
        }}
      />
      <ComputerPullRequestSharing
        key={JSON.stringify([left.endpoint.id, a.projects, a.incoming])}
        from={right.endpoint.name}
        to={left.endpoint.name}
        projects={left.projects}
        offering={a}
        using={b}
        lookup={(projectId) => request(stack, hub, from, { kind: "pull-request-scope", projectId })}
        onChange={(offering, using) => setReview({ ...review, a: offering, b: using })}
      />
      {second && (
        <LinkRoutes
          node={to}
          from={right.endpoint.name}
          link={second}
          hub={hub}
          disabled={saving}
          onChanged={onChanged}
        />
      )}
      <label className="connections-map__node-select">
        <OctantCheckbox
          checked={a.syncMemory === true && b.syncMemory === true}
          onChange={(event) => {
            const syncMemory = event.target.checked;
            setReview({ ...review, a: { ...a, syncMemory }, b: { ...b, syncMemory } });
          }}
        />
        Allow memory sync
      </label>
      {Boolean(a.syncMemory) !== Boolean(b.syncMemory) && (
        <span className="connections-map__node-meta">
          Memory sync needs approval on both computers.
        </span>
      )}
      {a.syncMemory && b.syncMemory && (
        <span className="connections-map__node-meta">
          Choose which computers share notes in Settings › Memory on each computer.
        </span>
      )}
      <div className="connections-map__actions">
        <OctantButton
          type="button"
          size="sm"
          variant="default"
          disabled={saving || !canSave}
          onClick={() => void save(false)}
        >
          Approve link
        </OctantButton>
        {(first?.access || second?.access) && (
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={saving}
            onClick={() => void save(true)}
          >
            Revoke link
          </OctantButton>
        )}
        {message && <span role="status">{message}</span>}
      </div>
    </div>
  );
}

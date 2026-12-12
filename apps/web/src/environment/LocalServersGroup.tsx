import "../styles/local-servers.css";
import type {
  LocalServerListener,
  LocalServerListenerId,
  LocalServerOpenTarget,
  LocalServerSnapshot,
} from "@octant/contracts";
import {
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Copy,
  Ellipsis,
  ExternalLink,
  Radio,
  ShieldAlert,
  Stop,
} from "../ui/icons";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantPopover } from "../ui/base/OctantPopover";
import {
  OctantMenuRoot,
  OctantMenuTrigger,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuPopup,
  OctantMenuItem,
  OctantMenuGroupLabel,
  OctantMenuGroup,
} from "../ui/base/OctantMenu";
import { groupLocalServerListeners, type LocalServerListenerGroup } from "./localServerGroups";
import type { LocalServersController } from "./useLocalServersController";
import { EnvironmentGroup } from "./EnvironmentGroup";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface LocalServersGroupProps {
  readonly controller: Pick<
    LocalServersController,
    "status" | "snapshot" | "errorMessage" | "failure" | "busyListenerId" | "open" | "stop"
  >;
  /**
   * Creates a new host-owned Browser tab allowed to reach exactly one origin.
   * Absent means this host has nowhere to put the tab, so the Open control is
   * not rendered at all — a visible button that discards its target would be a
   * dead affordance.
   */
  readonly onOpenTarget?: (target: LocalServerOpenTarget) => void | Promise<void>;
  /** Writes the URL to the host clipboard. Absent hides the Copy control. */
  readonly onCopyUrl?: (url: string) => void | Promise<void>;
  /** Reason the section is unavailable, e.g. a thread with no bound root. */
  readonly unavailableReason?: string | undefined;
}

/**
 * Code Environment "Local servers" section.
 *
 * Rows are grouped by process and port so a dual-stack loopback listener is
 * one server. Stop is exactly what the host classified: Octant-owned safe
 * stops, leftover confirmation, or a reason with no fake control.
 * Unclassified processes are absent from the snapshot; this surface is not a
 * host process inventory.
 */
export function LocalServersGroup(props: LocalServersGroupProps) {
  const [confirming, setConfirming] = useState<LocalServerListenerId>();

  if (props.unavailableReason !== undefined) {
    return (
      <p className="local-servers__state" role="status">
        {props.unavailableReason}
      </p>
    );
  }
  if (props.controller.status === "loading") {
    return (
      <p className="local-servers__state" role="status">
        Looking for local servers…
      </p>
    );
  }
  if (props.controller.status === "error") {
    return (
      <OctantAlert className="local-servers__error" tone="danger">
        {props.controller.errorMessage ?? "Local servers are unavailable."}
      </OctantAlert>
    );
  }
  if (props.controller.snapshot === undefined) {
    return (
      <p className="local-servers__state" role="status">
        Octant is not observing local servers for this thread.
      </p>
    );
  }

  const snapshot: LocalServerSnapshot = props.controller.snapshot;
  const currentCheckout = groupLocalServerListeners(snapshot.currentCheckout);
  const other = groupLocalServerListeners(snapshot.other);
  const total = currentCheckout.length + other.length;

  return (
    <div aria-label="Local servers" className="local-servers">
      {props.controller.failure === undefined ? null : (
        <OctantAlert className="local-servers__error" tone="danger">
          <CircleAlert aria-hidden="true" size={16} />
          {props.controller.failure.message}
        </OctantAlert>
      )}

      {total === 0 ? (
        <p className="local-servers__state" role="status">
          No local user or development servers are running.
        </p>
      ) : null}

      <LocalServerGroupSection
        {...props}
        confirming={confirming}
        heading="This checkout"
        groups={currentCheckout}
        setConfirming={setConfirming}
      />
      {currentCheckout.length === 0 && other.length > 0 ? (
        <p className="local-servers__state">No servers in this checkout.</p>
      ) : null}
      {other.length === 0 ? null : (
        <EnvironmentGroup title="Other servers" summary={String(other.length)}>
          <LocalServerGroupSection
            {...props}
            confirming={confirming}
            heading="Elsewhere on this computer"
            groups={other}
            setConfirming={setConfirming}
          />
        </EnvironmentGroup>
      )}
    </div>
  );
}

function LocalServerGroupSection(
  props: LocalServersGroupProps & {
    readonly heading: string;
    readonly groups: ReadonlyArray<LocalServerListenerGroup>;
    readonly confirming: LocalServerListenerId | undefined;
    readonly setConfirming: (next: LocalServerListenerId | undefined) => void;
  },
) {
  if (props.groups.length === 0) return null;
  return (
    <section aria-label={props.heading} className="local-servers__group">
      <h3
        aria-label={`${props.heading}, ${String(props.groups.length)} ${props.groups.length === 1 ? "server" : "servers"}`}
        className="local-servers__group-heading"
      >
        {props.heading} ({String(props.groups.length)})
      </h3>
      {props.groups.map((group) => {
        const listener = group.primary;
        return (
          <LocalServerRow
            key={group.key}
            busy={props.controller.busyListenerId === listener.listenerId}
            confirming={props.confirming === listener.listenerId}
            group={group}
            listener={listener}
            onCancelConfirm={() => props.setConfirming(undefined)}
            onCopyUrl={props.onCopyUrl}
            {...(props.onOpenTarget === undefined
              ? {}
              : {
                  onOpen: async () => {
                    const target = await props.controller.open(listener.listenerId);
                    if (target !== undefined) await props.onOpenTarget?.(target);
                  },
                })}
            onRequestStop={() => props.setConfirming(listener.listenerId)}
            onStop={async () => {
              await props.controller.stop(listener.listenerId, {
                acknowledgedProcessName: listener.processName,
                acknowledgedPort: listener.port,
                ...(listener.workingDirectory === undefined
                  ? {}
                  : { acknowledgedWorkingDirectory: listener.workingDirectory }),
              });
              props.setConfirming(undefined);
            }}
            onStopImmediately={async () => {
              await props.controller.stop(listener.listenerId);
            }}
          />
        );
      })}
    </section>
  );
}

const ROW_FEEDBACK_CLEAR_MS = 2_500;

function LocalServerRow(props: {
  readonly group: LocalServerListenerGroup;
  readonly listener: LocalServerListener;
  readonly busy: boolean;
  readonly confirming: boolean;
  readonly onOpen?: (() => void | Promise<void>) | undefined;
  readonly onStop: () => void | Promise<void>;
  readonly onStopImmediately: () => void | Promise<void>;
  readonly onRequestStop: () => void;
  readonly onCancelConfirm: () => void;
  readonly onCopyUrl?: ((url: string) => void | Promise<void>) | undefined;
}) {
  const listener = props.listener;
  const health = healthPresentation(listener);
  const HealthIcon = health.icon;
  const stoppable = listener.stop.status === "available";
  const needsConfirmation = stoppable && listener.stop.confirmationRequired;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    readonly kind: "confirmation" | "failure";
    readonly text: string;
  }>();

  useEffect(() => {
    if (feedback?.kind !== "confirmation") return;
    const timer = setTimeout(() => setFeedback(undefined), ROW_FEEDBACK_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const onOpen = props.onOpen;
  const onCopyUrl = props.onCopyUrl;
  const urls = uniqueUrls(props.group.listeners);
  const name =
    listener.framework === undefined
      ? listener.processName
      : `${listener.processName} · ${listener.framework}`;

  return (
    <div className="local-servers__row" data-listener-id={listener.listenerId}>
      <div className="local-servers__identity">
        <span className="local-servers__name">{name}</span>
        <span className="local-servers__url" title={urls.join(", ")}>
          {urls[0] ?? String(listener.url)}
          {urls.length > 1 ? ` · ${String(urls.length)} addresses` : ""}
        </span>
        <span className="local-servers__meta">
          <HealthIcon aria-hidden="true" size={16} />
          {health.label}
        </span>
      </div>

      <div className="local-servers__actions">
        {listener.openAvailable && onOpen !== undefined ? (
          <OctantButton
            aria-label={`Open ${String(listener.url)} in a new Browser tab`}
            disabled={props.busy}
            onClick={() =>
              void (async () => {
                setFeedback(undefined);
                try {
                  await onOpen();
                } catch {
                  setFeedback({
                    kind: "failure",
                    text: "Octant could not open a Browser tab for this server.",
                  });
                }
              })()
            }
            type="button"
            variant="ghost"
          >
            <ExternalLink aria-hidden="true" size={16} />
            <span>Open</span>
          </OctantButton>
        ) : null}

        {onCopyUrl === undefined || urls.length === 0 ? (
          <OctantPopover
            align="end"
            onOpenChange={setDetailsOpen}
            open={detailsOpen}
            side="bottom"
            title="Server details"
            trigger={
              <>
                <Ellipsis aria-hidden="true" size={16} />
                <span>More</span>
              </>
            }
            triggerClassName="local-servers__more"
            triggerLabel={`More actions for ${name} on port ${String(listener.port)}`}
            triggerVariant="ghost"
          >
            <div className="local-servers__details">
              <Radio aria-hidden="true" size={16} />
              {bindScopeLabel(props.group.listeners)}
            </div>
            <div className="local-servers__details">{startSourceLabel(listener)}</div>
            {listener.workingDirectory === undefined ? null : (
              <div className="local-servers__details" title={listener.workingDirectory}>
                {listener.workspaceLabel ?? listener.workingDirectory}
              </div>
            )}
          </OctantPopover>
        ) : (
          <OctantMenuRoot>
            <OctantMenuTrigger
              className="local-servers__more"
              aria-label={`More actions for ${name} on port ${String(listener.port)}`}
            >
              <Ellipsis aria-hidden="true" size={16} />
              <span>More</span>
            </OctantMenuTrigger>
            <OctantMenuPortal>
              <OctantMenuPositioner>
                <OctantMenuPopup aria-label="More actions">
                  {urls.map((url) => (
                    <OctantMenuItem
                      aria-label={`Copy ${url}`}
                      key={url}
                      onClick={() =>
                        void (async () => {
                          setFeedback(undefined);
                          try {
                            await onCopyUrl(url);
                            setFeedback({ kind: "confirmation", text: "Copied" });
                          } catch {
                            setFeedback({
                              kind: "failure",
                              text: "Octant could not copy the URL.",
                            });
                          }
                        })()
                      }
                    >
                      <Copy aria-hidden="true" size={16} />
                      <span>{urls.length === 1 ? "Copy URL" : `Copy ${url}`}</span>
                    </OctantMenuItem>
                  ))}
                  <OctantMenuGroup>
                    <OctantMenuGroupLabel className="local-servers__details">
                      <Radio aria-hidden="true" size={16} />
                      {bindScopeLabel(props.group.listeners)}
                    </OctantMenuGroupLabel>
                    <OctantMenuGroupLabel className="local-servers__details">
                      {startSourceLabel(listener)}
                    </OctantMenuGroupLabel>
                    {listener.workingDirectory === undefined ? null : (
                      <OctantMenuGroupLabel
                        className="local-servers__details"
                        title={listener.workingDirectory}
                      >
                        {listener.workspaceLabel ?? listener.workingDirectory}
                      </OctantMenuGroupLabel>
                    )}
                  </OctantMenuGroup>
                </OctantMenuPopup>
              </OctantMenuPositioner>
            </OctantMenuPortal>
          </OctantMenuRoot>
        )}

        {feedback === undefined ? null : (
          /* ui-boundary-exception: compact-status */
          <span
            className={`local-servers__action-feedback local-servers__action-feedback--${feedback.kind}`}
            role={feedback.kind === "failure" ? "alert" : "status"}
          >
            {feedback.text}
          </span>
        )}

        {listener.stop.status === "available" ? (
          <OctantButton
            aria-label={`Stop ${listener.processName} on port ${String(listener.port)}`}
            disabled={props.busy}
            onClick={() =>
              needsConfirmation ? props.onRequestStop() : void props.onStopImmediately()
            }
            type="button"
            variant="ghost"
          >
            <Stop aria-hidden="true" size={16} weight="fill" />
            <span>Stop</span>
          </OctantButton>
        ) : (
          <span className="local-servers__stop-unavailable">
            <ShieldAlert aria-hidden="true" size={16} />
            {listener.stop.reason}
          </span>
        )}
      </div>

      <OctantDialogPresence>
        {props.confirming && needsConfirmation ? (
          <OctantConfirmDialog
            cancelLabel="Keep it running"
            confirmLabel="Stop this server"
            destructive
            onCancel={props.onCancelConfirm}
            onConfirm={() => void props.onStop()}
            title="Confirm stop"
          >
            Stop {listener.processName} on port {listener.port}
            {listener.workingDirectory === undefined ? "" : ` in ${listener.workingDirectory}`}?
            Octant cannot verify that it still owns this server.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

function uniqueUrls(listeners: ReadonlyArray<LocalServerListener>): ReadonlyArray<string> {
  return [...new Set(listeners.map((listener) => String(listener.url)))];
}

function bindScopeLabel(listeners: ReadonlyArray<LocalServerListener>): string {
  const scopes = new Set(listeners.map((listener) => listener.bindScope));
  if (scopes.has("lan") && scopes.has("loopback")) {
    return "This computer and the local network";
  }
  return scopes.has("lan") ? "Reachable on your network" : "This computer only";
}

function healthPresentation(listener: LocalServerListener) {
  switch (listener.health) {
    case "listening":
      return { icon: CircleCheck, label: "Listening" };
    case "unresponsive":
      return { icon: CircleAlert, label: "Alive, but not responding" };
    case "unknown":
      return { icon: CircleHelp, label: "Octant could not check this server" };
  }
}

function startSourceLabel(listener: LocalServerListener): string {
  switch (listener.startSource) {
    case "octant":
      return "Started by Octant";
    case "vscode":
      return "Started by VS Code";
    case "claude":
      return "Started by Claude";
    case "codex":
      return "Started by Codex";
    case "other-editor":
      return "Started by another editor";
    case "unknown":
      return "Start source unknown";
  }
}

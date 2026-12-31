import "../styles/environment.css";
import type {
  LocalServerListener,
  LocalServerListenerId,
  LocalServerOpenTarget,
} from "@octant/contracts";
import { Copy, Ellipsis, Globe, Monitor, Stop } from "../ui/icons";
import { useEffect, useId, useState } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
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
import { OctantButton } from "../ui/base/OctantButton";
import { groupLocalServerListeners, type LocalServerListenerGroup } from "./localServerGroups";
import type { LocalServersController } from "./useLocalServersController";
import {
  EnvironmentGroup,
  EnvironmentHead,
  EnvironmentItem,
  EnvironmentMore,
  EnvironmentTile,
} from "./EnvironmentGroup";
import { OctantAlert } from "../ui/base/OctantAlert";
import { localServerName } from "@octant/domain/local-server-name";

export interface LocalServersGroupProps {
  readonly controller: Pick<
    LocalServersController,
    "status" | "snapshot" | "errorMessage" | "failure" | "busyListenerId" | "open" | "stop"
  >;
  /**
   * Creates a new host-owned Browser tab allowed to reach exactly one origin.
   * Absent means this host has nowhere to put the tab, so a server's row is a
   * plain fact: a button that discards its target would be a dead affordance.
   */
  readonly onOpenTarget?: (target: LocalServerOpenTarget) => void | Promise<void>;
  /** Writes the URL to the host clipboard. Absent hides the Copy control. */
  readonly onCopyUrl?: (url: string) => void | Promise<void>;
}

/** This checkout's servers always in view; the rest stand behind "Show N more". */
const SERVERS_IN_VIEW = 4;

/**
 * The servers Octant knows on this computer, under their small name: each of
 * this checkout's by its address with what it is under it, and the ones
 * elsewhere behind one row with their number. Nothing running draws nothing.
 *
 * Rows are grouped by process and port so a dual-stack loopback listener is
 * one server. Stop is exactly what the host classified: Octant-owned safe
 * stops, leftover confirmation, or a reason with no fake control.
 * Unclassified processes are absent from the snapshot; this surface is not a
 * host process inventory.
 */
export function LocalServersGroup(props: LocalServersGroupProps) {
  const [confirming, setConfirming] = useState<LocalServerListenerId>();
  const [showingAll, setShowingAll] = useState(false);
  const { controller } = props;
  if (controller.status === "error") {
    return (
      <OctantAlert className="environment-servers__alert" layout="row" tone="danger">
        {controller.errorMessage ?? "Local servers are unavailable."}
      </OctantAlert>
    );
  }
  if (controller.snapshot === undefined) return null;
  const currentCheckout = groupLocalServerListeners(controller.snapshot.currentCheckout);
  const other = groupLocalServerListeners(controller.snapshot.other);
  if (currentCheckout.length + other.length === 0 && controller.failure === undefined) return null;
  const rows = (groups: ReadonlyArray<LocalServerListenerGroup>) =>
    groups.map((group) => {
      const listener = group.primary;
      return (
        <LocalServerRow
          key={group.key}
          busy={controller.busyListenerId === listener.listenerId}
          confirming={confirming === listener.listenerId}
          group={group}
          listener={listener}
          onCancelConfirm={() => setConfirming(undefined)}
          onCopyUrl={props.onCopyUrl}
          {...(props.onOpenTarget === undefined
            ? {}
            : {
                onOpen: async () => {
                  const target = await controller.open(listener.listenerId);
                  if (target !== undefined) await props.onOpenTarget?.(target);
                },
              })}
          onRequestStop={() => setConfirming(listener.listenerId)}
          onStop={async () => {
            await controller.stop(listener.listenerId, {
              acknowledgedProcessName: listener.processName,
              acknowledgedPort: listener.port,
              ...(listener.workingDirectory === undefined
                ? {}
                : { acknowledgedWorkingDirectory: listener.workingDirectory }),
            });
            setConfirming(undefined);
          }}
          onStopImmediately={async () => {
            await controller.stop(listener.listenerId);
          }}
        />
      );
    });

  const foldedCount = currentCheckout.length - SERVERS_IN_VIEW;
  return (
    <div
      aria-label="Local servers"
      className="environment-section environment-servers"
      role="group"
    >
      <EnvironmentHead title="Servers" />
      {controller.failure === undefined ? null : (
        <OctantAlert className="environment-servers__alert" layout="row" tone="danger">
          {controller.failure.message}
        </OctantAlert>
      )}
      {rows(currentCheckout.slice(0, SERVERS_IN_VIEW))}
      {foldedCount <= 0 ? null : (
        <EnvironmentMore
          count={foldedCount}
          of={["server", "servers"]}
          onToggle={() => setShowingAll((current) => !current)}
          open={showingAll}
        />
      )}
      {showingAll ? rows(currentCheckout.slice(SERVERS_IN_VIEW)) : null}
      {other.length === 0 ? null : (
        <EnvironmentGroup
          arrow
          body="list"
          hint="Servers running elsewhere on this computer"
          icon={Monitor}
          summary={String(other.length)}
          title="Other servers"
        >
          {rows(other)}
        </EnvironmentGroup>
      )}
    </div>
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
  const stoppable = listener.stop.status === "available";
  const needsConfirmation = stoppable && listener.stop.confirmationRequired;
  const describedBy = useId();
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), ROW_FEEDBACK_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const onOpen = props.onOpen;
  const onCopyUrl = props.onCopyUrl;
  const urls = uniqueUrls(props.group.listeners);
  const url = urls[0] ?? String(listener.url);
  const name =
    listener.framework === undefined
      ? listener.processName
      : `${listener.processName} · ${listener.framework}`;
  const health = healthWords(listener);
  const place = listener.workspaceLabel ?? listener.workingDirectory;
  const content = (
    <>
      <EnvironmentTile icon={Globe} />
      <span className="environment-server__text">
        <span className="environment-row__title">{serverAddress(url)}</span>
        <span className="environment-server__what">
          {copied ? (
            <span role="status">Copied</span>
          ) : (
            [
              localServerName(listener),
              // "Vite" alone says less than what runs it.
              listener.framework === undefined ? undefined : listener.processName,
              health.short,
            ]
              .filter((part) => part !== undefined)
              .join(" \u00b7 ")
          )}
        </span>
      </span>
    </>
  );
  // What the address cannot say, for the pointer and for a screen reader.
  const facts = [
    name,
    health.long,
    ...(urls.length > 1 ? [`${String(urls.length)} addresses`] : []),
  ].join(", ");

  return (
    <div
      className="environment-server"
      data-copied={copied ? "true" : undefined}
      data-listener-id={listener.listenerId}
    >
      <EnvironmentItem>
        {listener.openAvailable && onOpen !== undefined ? (
          <OctantButton
            aria-describedby={describedBy}
            aria-label={`Open ${String(listener.url)} in a new Browser tab`}
            className="environment-row environment-link window-no-drag"
            disabled={props.busy}
            onClick={() =>
              void (async () => {
                setFailure(undefined);
                try {
                  await onOpen();
                } catch {
                  setFailure("Octant could not open a Browser tab for this server.");
                }
              })()
            }
            title={facts}
            type="button"
            variant="bare"
          >
            {content}
          </OctantButton>
        ) : (
          <p aria-describedby={describedBy} className="environment-row" title={facts}>
            {content}
          </p>
        )}
        <span className="sr-only" id={describedBy}>
          {facts}
        </span>
        <div className="environment-item__actions">
          <OctantMenuRoot>
            <OctantMenuTrigger
              aria-label={`More actions for ${name} on port ${String(listener.port)}`}
              className="environment-menu-trigger window-no-drag"
            >
              <Ellipsis aria-hidden="true" size={16} />
            </OctantMenuTrigger>
            <OctantMenuPortal>
              <OctantMenuPositioner align="end">
                <OctantMenuPopup aria-label="More actions">
                  {onCopyUrl === undefined
                    ? null
                    : urls.map((address) => (
                        <OctantMenuItem
                          aria-label={`Copy ${address}`}
                          key={address}
                          onClick={() =>
                            void (async () => {
                              setFailure(undefined);
                              try {
                                await onCopyUrl(address);
                                setCopied(true);
                              } catch {
                                setFailure("Octant could not copy the URL.");
                              }
                            })()
                          }
                        >
                          <Copy aria-hidden="true" size={16} />
                          <span>{urls.length === 1 ? "Copy URL" : `Copy ${address}`}</span>
                        </OctantMenuItem>
                      ))}
                  {stoppable ? (
                    <OctantMenuItem
                      aria-label={`Stop ${listener.processName} on port ${String(listener.port)}`}
                      disabled={props.busy}
                      onClick={() =>
                        needsConfirmation ? props.onRequestStop() : void props.onStopImmediately()
                      }
                    >
                      <Stop aria-hidden="true" size={16} weight="fill" />
                      <span>Stop</span>
                    </OctantMenuItem>
                  ) : null}
                  <OctantMenuGroup>
                    {[
                      ...(listener.stop.status === "available" ? [] : [listener.stop.reason]),
                      name,
                      bindScopeLabel(props.group.listeners),
                      startSourceLabel(listener),
                      ...(place === undefined ? [] : [place]),
                    ].map((fact, index) => (
                      <OctantMenuGroupLabel
                        className="environment-server__fact"
                        // Two facts can read the same: a server named for its folder.
                        key={`${String(index)} ${fact}`}
                        {...(fact === place ? { title: listener.workingDirectory } : {})}
                      >
                        {fact}
                      </OctantMenuGroupLabel>
                    ))}
                  </OctantMenuGroup>
                </OctantMenuPopup>
              </OctantMenuPositioner>
            </OctantMenuPortal>
          </OctantMenuRoot>
        </div>
      </EnvironmentItem>
      {failure === undefined ? null : (
        /* ui-boundary-exception: compact-status */
        <p className="environment-row__note" role="alert">
          {failure}
        </p>
      )}
      <OctantDialogPresence>
        {props.confirming && needsConfirmation ? (
          <OctantConfirmDialog
            confirmLabel="Stop server"
            destructive
            onCancel={props.onCancelConfirm}
            onConfirm={() => void props.onStop()}
            title={`Stop ${listener.processName} on port ${String(listener.port)}?`}
          >
            {listener.workingDirectory === undefined
              ? ""
              : `It runs in ${listener.workingDirectory}. `}
            Octant cannot verify that it still owns this server.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/** "127.0.0.1:5173": the address a person types, without its scheme and trailing slash. */
function serverAddress(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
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

/**
 * What is wrong with a server, in a word on its second line, and the whole
 * sentence for its tooltip and description. One that answers needs no word: it
 * stands in the list because it runs, and the row says what it is instead.
 */
function healthWords(listener: LocalServerListener): {
  readonly short?: string;
  readonly long: string;
} {
  switch (listener.health) {
    case "listening":
      return { long: "listening" };
    case "unresponsive":
      return { short: "Not responding", long: "alive, but not responding" };
    case "unknown":
      return { short: "Not checked", long: "Octant could not check this server" };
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

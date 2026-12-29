import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type {
  ThreadConnectorOfferSource,
  ThreadConnectorRuntimeState,
  ThreadMcpDiagnosticsView,
  ThreadNextTurnConnector,
} from "@octant/contracts/extension-rpc";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ComposerExtensionSelection } from "../composer/composerExtensionSelection";
import { ChevronDown, Plug } from "../ui/icons";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { ProjectConnectorOverrideControl } from "./ProjectConnectorOverrideControl";
import "./thread-connectors-popover.css";

export type ThreadConnectorsClient = Pick<ExtensionClient, "projectPins" | "mcpServerSignIn"> &
  Partial<Pick<ExtensionClient, "threadMcpDiagnostics" | "relayMcpServerSignIn">>;

export interface ThreadConnectorsPopoverProps {
  readonly client: ThreadConnectorsClient | undefined;
  readonly mode: ThreadRoute;
  readonly threadId: string | undefined;
  /** Optional current Project id, used to invalidate cached state immediately on switch. */
  readonly projectId?: string | null;
  /** Draft composer receipts (`@` mentions) to preview on the next turn. */
  readonly receipts?: ReadonlyArray<ComposerExtensionSelection>;
  /** Draft composer selections to preview on the next turn. */
  readonly selections?: ReadonlyArray<ExtensionSelection>;
  /** Draft composer `@` references to preview on the next turn. */
  readonly references?: ReadonlyArray<string>;
  readonly onOpenConnectorSettings?: () => void;
  readonly disabled?: boolean;
}

const SOURCE_LABEL: Readonly<Record<ThreadConnectorOfferSource, string>> = {
  explicit: "Mentioned with @",
  "project-pin": "Project always offer",
  inherited: "From thread start",
  "project-suppressed": "Only with @",
};

const RUNTIME_LABEL: Readonly<Record<ThreadConnectorRuntimeState, string>> = {
  "live-connected": "Connected",
  "cached-deferred": "Cached",
  cold: "Not connected yet",
  connecting: "Connecting",
  "needs-sign-in": "Needs sign-in",
  failed: "Connection failed",
  blocked: "Blocked",
  off: "Off",
};

function formatTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function connectorDisplayName(packageName: string, serverName: string): string {
  return packageName === serverName ? serverName : `${packageName} · ${serverName}`;
}

function nextTurnStatusBadge(item: ThreadNextTurnConnector): {
  readonly tone: "positive" | "held" | "neutral";
  readonly label: string;
} {
  if (item.needsSignIn) return { tone: "held", label: "Needs sign-in" };
  if (item.eligible) return { tone: "positive", label: "Eligible" };
  if (item.reasonCode === "project-suppressed") return { tone: "neutral", label: "Only with @" };
  return { tone: "neutral", label: "Not offered" };
}

/**
 * On-demand diagnostic popover showing which MCP tools this thread's active
 * turn holds and what its next turn will offer.
 *
 * Strictly passive:
 * - Fetches `/api/extensions/thread-diagnostics` ONLY when opened.
 * - Never mounts `McpServerSignInControl` eagerly on open; mounts sign-in
 *   only after the person explicitly clicks the Sign in button for a server.
 */
export function ThreadConnectorsPopover(props: ThreadConnectorsPopoverProps) {
  const { client, mode, threadId, projectId, receipts, selections, references } = props;
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ThreadMcpDiagnosticsView>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [savingExtensionId, setSavingExtensionId] = useState<string>();
  // Sign-in controls are NEVER mounted until the person explicitly clicks Sign in.
  const [mountedSignInKey, setMountedSignInKey] = useState<string>();
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestSeqRef = useRef(0);

  // Immediately clear stale view and sign-in state when switching mode/thread/Project.
  useEffect(() => {
    requestSeqRef.current += 1;
    setView(undefined);
    setError(undefined);
    setMountedSignInKey(undefined);
    setSavingExtensionId(undefined);
  }, [mode, threadId, projectId]);

  const carriedJson = useMemo(() => {
    const selectionMap = new Map<string, ExtensionSelection>();
    for (const receipt of receipts ?? []) {
      if (receipt.selection !== undefined) {
        selectionMap.set(JSON.stringify(receipt.selection), receipt.selection);
      }
    }
    for (const selection of selections ?? []) {
      selectionMap.set(JSON.stringify(selection), selection);
    }
    const refSet = new Set<string>(references ?? []);
    for (const receipt of receipts ?? []) {
      if (receipt.selection === undefined) {
        refSet.add(receipt.reference.slice(0, 256));
      }
    }
    return JSON.stringify({
      selections: [...selectionMap.values()].slice(0, 32),
      references: [...refSet].slice(0, 32),
    });
  }, [receipts, selections, references]);

  const loadDiagnostics = useCallback(
    async (signal: AbortSignal) => {
      if (client?.threadMcpDiagnostics === undefined || threadId === undefined) return;
      const requestSeq = ++requestSeqRef.current;
      setLoading(true);
      setError(undefined);
      try {
        const carried = JSON.parse(carriedJson) as {
          readonly selections: ReadonlyArray<ExtensionSelection>;
          readonly references: ReadonlyArray<string>;
        };
        const next = await client.threadMcpDiagnostics(
          {
            mode,
            threadId,
            ...(carried.selections.length === 0 ? {} : { selections: carried.selections }),
            ...(carried.references.length === 0 ? {} : { references: carried.references }),
          },
          signal,
        );
        if (
          !signal.aborted &&
          requestSeq === requestSeqRef.current &&
          next.mode === mode &&
          next.threadId === threadId &&
          (projectId === undefined ||
            (next.projectId === null
              ? projectId === null
              : String(next.projectId) === String(projectId)))
        ) {
          setView(next);
        }
      } catch {
        if (!signal.aborted && requestSeq === requestSeqRef.current) {
          setView(undefined);
          setMountedSignInKey(undefined);
          setError("Could not read this thread's connectors. Try again.");
        }
      } finally {
        if (!signal.aborted && requestSeq === requestSeqRef.current) setLoading(false);
      }
    },
    [client, mode, threadId, projectId, carriedJson],
  );

  useEffect(() => {
    if (!open) {
      requestSeqRef.current += 1;
      setMountedSignInKey(undefined);
      return undefined;
    }
    const controller = new AbortController();
    void loadDiagnostics(controller.signal);
    return () => controller.abort();
  }, [open, loadDiagnostics, reloadNonce]);

  // Never render or submit actions against a cached view belonging to a previous thread or Project.
  const activeView =
    view !== undefined &&
    view.mode === mode &&
    view.threadId === threadId &&
    (projectId === undefined ||
      (view.projectId === null ? projectId === null : String(view.projectId) === String(projectId)))
      ? view
      : undefined;

  if (client?.threadMcpDiagnostics === undefined || threadId === undefined) return null;

  const setProjectOverride = async (extensionId: string, nextMode: ExtensionProjectOfferMode) => {
    if (
      activeView === undefined ||
      activeView.projectId === null ||
      !activeView.canEditProjectOverride ||
      savingExtensionId !== undefined
    )
      return;
    setSavingExtensionId(extensionId);
    setError(undefined);
    try {
      await client.projectPins({
        kind: "set-offer",
        projectId: activeView.projectId,
        extensionId: extensionId as never,
        mode: nextMode,
      });
      setReloadNonce((n) => n + 1);
    } catch {
      setError("Could not update the Project connector override. Try again.");
    } finally {
      setSavingExtensionId(undefined);
    }
  };

  return (
    <OctantPopover
      align="start"
      className="thread-connectors__popover"
      initialFocus="popup"
      onOpenChange={setOpen}
      open={open}
      side="top"
      titledBy={titleId}
      trigger={
        <>
          <Plug aria-hidden="true" size={16} />
          <span>Connectors</span>
          <ChevronDown aria-hidden="true" size={12} />
        </>
      }
      triggerClassName="checkout-composer-choice__trigger"
      triggerDisabled={props.disabled === true}
      triggerLabel="Thread connectors"
      triggerVariant="ghost"
    >
      <div className="thread-connectors__header">
        <h3 className="thread-connectors__title" id={titleId}>
          Connectors for this thread
        </h3>
        {activeView?.projectName === undefined ? null : (
          <OctantBadge variant="secondary">{activeView.projectName}</OctantBadge>
        )}
      </div>

      <div className="thread-connectors__body">
        {loading && activeView === undefined ? (
          <p className="oct-meta" role="status">
            Checking thread connectors…
          </p>
        ) : null}

        {error === undefined ? null : <OctantAlert tone="warning">{error}</OctantAlert>}

        {activeView !== undefined && activeView.activeTurn !== undefined ? (
          <section aria-label="Active turn" className="thread-connectors__section">
            <div className="thread-connectors__section-head">
              <h4 className="thread-connectors__section-title">Active turn</h4>
              <span className="oct-meta">
                Started {formatTime(activeView.activeTurn.turnStartedAt)}
              </span>
            </div>
            {activeView.activeTurn.servers.length === 0 ? (
              <p className="oct-meta">No connectors were attached when this turn started.</p>
            ) : (
              <ul className="thread-connectors__list">
                {activeView.activeTurn.servers.map((server) => (
                  <li
                    className="thread-connectors__item"
                    key={`${server.extensionId}/${server.componentId}`}
                  >
                    <div className="thread-connectors__item-head">
                      <span className="thread-connectors__item-name">
                        {connectorDisplayName(server.packageName, server.serverName)}
                      </span>
                      <div className="thread-connectors__badges">
                        <OctantBadge variant="secondary">{SOURCE_LABEL[server.source]}</OctantBadge>
                        {server.currentRuntimeState !== server.runtimeAtStart ? (
                          <OctantStatusChip tone="held">
                            {`Now: ${RUNTIME_LABEL[server.currentRuntimeState]}`}
                          </OctantStatusChip>
                        ) : (
                          <OctantStatusChip tone="positive">Attached</OctantStatusChip>
                        )}
                      </div>
                    </div>
                    {server.toolNames.length > 0 ? (
                      <ul
                        aria-label={`${server.serverName} tools`}
                        className="thread-connectors__tools"
                      >
                        {server.toolNames.map((toolName) => (
                          <li className="thread-connectors__tool-chip" key={toolName}>
                            {toolName}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="oct-meta">Attached at turn start.</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {activeView !== undefined ? (
          <section aria-label="Next turn" className="thread-connectors__section">
            <div className="thread-connectors__section-head">
              <h4 className="thread-connectors__section-title">Next turn</h4>
            </div>

            {activeView.providerCarriesTools === "unsupported" ? (
              <p className="oct-meta">The current model does not carry Octant connector tools.</p>
            ) : null}

            {activeView.fixedToolContinuation === "handoff-required" ? (
              <p className="oct-meta">
                This provider uses a fixed tool list per session; changing offered connectors will
                start a fresh session on the next turn.
              </p>
            ) : activeView.fixedToolContinuation === "unknown" ? (
              <p className="oct-meta">
                This provider binds tools when a session starts; changing connectors may require a
                fresh session on the next turn.
              </p>
            ) : null}

            {activeView.nextTurn.length === 0 ? (
              <p className="oct-meta">
                No connectors are scheduled for this thread. Type @ to mention one, or adjust
                defaults in Settings.
              </p>
            ) : (
              <ul className="thread-connectors__list">
                {activeView.nextTurn.map((item) => {
                  const itemKey = `${item.extensionId}/${item.componentId}`;
                  const badge = nextTurnStatusBadge(item);
                  const signInMounted = mountedSignInKey === itemKey;
                  return (
                    <li className="thread-connectors__item" key={itemKey}>
                      <div className="thread-connectors__item-head">
                        <span className="thread-connectors__item-name">
                          {connectorDisplayName(item.packageName, item.serverName)}
                        </span>
                        <div className="thread-connectors__badges">
                          <OctantBadge variant="secondary">{SOURCE_LABEL[item.source]}</OctantBadge>
                          <OctantStatusChip tone={badge.tone}>{badge.label}</OctantStatusChip>
                        </div>
                      </div>

                      {item.eligible &&
                      item.toolsSource !== "unknown" &&
                      item.toolNames.length > 0 ? (
                        <ul
                          aria-label={`${item.serverName} tools`}
                          className="thread-connectors__tools"
                        >
                          {item.toolNames.map((toolName) => (
                            <li className="thread-connectors__tool-chip" key={toolName}>
                              {toolName}
                            </li>
                          ))}
                        </ul>
                      ) : item.eligible && item.toolsSource === "unknown" ? (
                        <p className="oct-meta">Eligible · tools known after first connection</p>
                      ) : null}

                      {!item.eligible && item.reason !== undefined ? (
                        <p className="oct-meta">{item.reason}</p>
                      ) : null}

                      {item.needsSignIn ? (
                        <div className="thread-connectors__signin-row">
                          {activeView.canSignIn ? (
                            signInMounted ? (
                              <McpServerSignInControl
                                client={client}
                                componentId={String(item.componentId)}
                                disabled={false}
                                extensionId={String(item.extensionId)}
                                knownToNeedSignIn
                                onChanged={() => setReloadNonce((n) => n + 1)}
                              />
                            ) : (
                              <OctantButton
                                onClick={() => setMountedSignInKey(itemKey)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                Sign in to {item.serverName}
                              </OctantButton>
                            )
                          ) : (
                            <p className="oct-meta">
                              Sign in from the Octant window on this computer.
                            </p>
                          )}
                        </div>
                      ) : null}

                      {activeView.canEditProjectOverride &&
                      activeView.projectId !== null &&
                      item.projectOverride !== undefined ? (
                        <div className="thread-connectors__override">
                          <span className="oct-meta">In this Project</span>
                          <ProjectConnectorOverrideControl
                            compact
                            disabled={savingExtensionId !== undefined}
                            mode={item.projectOverride}
                            onChange={(next) =>
                              void setProjectOverride(String(item.extensionId), next)
                            }
                            projectName={activeView.projectName ?? "this Project"}
                            supportsSuppress
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}
      </div>

      <div className="thread-connectors__footer">
        {props.onOpenConnectorSettings === undefined ? (
          <span className="oct-meta">Manage defaults in Settings › MCP &amp; Connectors.</span>
        ) : (
          <OctantButton
            onClick={() => {
              setOpen(false);
              props.onOpenConnectorSettings?.();
            }}
            size="sm"
            type="button"
            variant="link"
          >
            Open Connector settings
          </OctantButton>
        )}
        <OctantButton
          disabled={loading}
          onClick={() => setReloadNonce((n) => n + 1)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Refresh
        </OctantButton>
      </div>
    </OctantPopover>
  );
}

import type { LocalServerClient } from "@octant/client-runtime";
import type { LocalServerOpenTarget, RunningService } from "@octant/contracts";
import { CircleAlert, CircleHelp, ExternalLink, Globe2, Server, Square } from "../ui/icons";
import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { HomeListCardDefinition, HomeListRead } from "./homeCards";
import {
  NOT_OWNED_LABEL,
  REMOTE_OPEN_LIMITS,
  remoteOpenOffer,
  remoteForwardNote,
  type RemoteForwardOutcome,
  type RemoteOpenMode,
  type RemoteOpenOutcome,
  runningServiceHealthLabel,
  runningServiceName,
  runningServiceOrigin,
} from "./runningServices";
import { useRunningServices, type RunningServicesController } from "./useRunningServices";

export const RUNNING_SERVICES_CARD_ID = "running-services";

export interface RunningServicesCardSource {
  /** This window's Local servers reader; without one the card is not offered. */
  readonly client: LocalServerClient | undefined;
  /** Named only when the window is reading a computer that is not this one. */
  readonly host?: string;
  /**
   * Whether this window has somewhere to put the page for a service. A page the
   * host serves on its own loopback cannot be shown by another computer, so a
   * window reading a remote host offers Open only where the host can show it.
   */
  readonly canOpen: (service: RunningService) => boolean;
  /** Places a host-prepared target. May throw; the row then says Open failed. */
  readonly onOpenTarget: (
    service: RunningService,
    target: LocalServerOpenTarget,
  ) => void | Promise<void>;
  /**
   * Opens a server of another computer live on this one. Absent where this
   * window cannot (a browser without the desktop app, the phone); rows then
   * keep their picture of the page. The host judges every request again.
   */
  readonly openLive?: (service: RunningService, mode: RemoteOpenMode) => Promise<RemoteOpenOutcome>;
  /**
   * Forwards a server's port on another computer to this computer's loopback,
   * as raw TCP, for tools that are not a browser. Absent where this window
   * cannot; the host refuses a device its own person did not pair.
   */
  readonly forwardPort?: (service: RunningService) => Promise<RemoteForwardOutcome>;
  /**
   * Set where that computer admitted this device because the hub introduced
   * it: it forwards only a running server of a thread, so a row without one
   * offers no Forward port. That computer still checks its Act item.
   */
  readonly forwardsThreadServersOnly?: true;
}

/**
 * The Running services card: the dev servers and other listeners running in the
 * host's Code Projects, the ones Octant owns and any other no editor is known to
 * have started. It is offered only where
 * the window has a client for the host, and refreshes only while it is mounted
 * and the document is visible.
 */
export function createRunningServicesCard(
  source: RunningServicesCardSource,
): HomeListCardDefinition {
  return {
    id: RUNNING_SERVICES_CARD_ID,
    title: "Running services",
    icon: Server,
    defaultOn: true,
    available: source.client !== undefined,
    useListRows: () => useRunningServicesListRows(source),
  };
}

/**
 * Each listening server as a row of In progress, after the threads. It keeps the
 * row the card drew, with Open and Stop (confirmed where Octant does not own the
 * server), because those actions have no other home on the start screen. A host
 * that could not look says nothing here.
 */
function useRunningServicesListRows(source: RunningServicesCardSource): HomeListRead {
  const controller = useRunningServices({ client: source.client });
  if (controller.status === "loading") return { status: "loading" };
  if (controller.status === "unavailable") {
    // Said, not left quiet: a list with no servers in it would read as "nothing is running".
    return {
      status: "ready",
      rows: [],
      caveat: {
        text: controller.unavailableMessage ?? "Octant could not check for running services.",
      },
    };
  }
  return {
    status: "ready",
    // The host's last refusal of an Open or Stop, in its own words.
    ...(controller.failure === undefined ? {} : { caveat: { text: controller.failure.message } }),
    rows: controller.services.map((service) => ({
      id: `service:${String(service.listenerId)}`,
      section: "in-progress" as const,
      glyph: "service" as const,
      tone: "running" as const,
      label: runningServiceHealthLabel(service.health),
      title: runningServiceName(service),
      meta: [],
      custom: <RunningServiceListItem controller={controller} service={service} source={source} />,
    })),
  };
}

/**
 * A forward reaches `127.0.0.1:<port>` as raw TCP, so it needs no web answer:
 * a database or debug port the health probe grades unresponsive still
 * forwards. A service that answered only on `[::1]` would not be the one
 * reached, so it is not offered.
 */
export function RunningServiceListItem(props: {
  readonly controller: RunningServicesController;
  readonly service: RunningService;
  readonly source: RunningServicesCardSource;
  /**
   * Drawn in one of a Home tile's fixed slots: the name over one line, which
   * says a refusal or a note in place of the server's facts.
   */
  readonly slot?: true;
}) {
  const { controller, service, source } = props;
  const [confirming, setConfirming] = useState(false);
  // The host's refusal of an Open or Stop names no server, so it is said on
  // the row the person last acted on.
  const [acted, setActed] = useState(false);
  const { host, openLive, forwardPort } = source;
  return (
    <>
      <RunningServiceRow
        busy={controller.busyListenerId === service.listenerId}
        onOpen={async () => {
          setActed(true);
          const target = await controller.open(service);
          if (target !== undefined) await source.onOpenTarget(service, target);
        }}
        onStop={() => {
          setActed(true);
          if (service.stop.status === "available" && service.stop.confirmationRequired) {
            setConfirming(true);
          } else {
            void controller.stop(service, false);
          }
        }}
        {...(props.slot === undefined
          ? {}
          : {
              slot:
                acted && controller.failure !== undefined
                  ? { refusal: controller.failure.message }
                  : {},
            })}
        openable={source.canOpen(service)}
        {...(openLive === undefined || host === undefined
          ? {}
          : {
              remote: {
                offer: remoteOpenOffer(service, host),
                openLive: (mode: RemoteOpenMode) => openLive(service, mode),
              },
            })}
        {...(forwardPort === undefined ||
        host === undefined ||
        service.forwardable !== true ||
        (source.forwardsThreadServersOnly === true && service.thread === undefined)
          ? {}
          : { forwardPort: () => forwardPort(service) })}
        service={service}
        {...(host === undefined ? {} : { host })}
      />
      <OctantDialogPresence>
        {confirming ? (
          <OctantConfirmDialog
            cancelLabel="Keep it running"
            confirmLabel="Stop this server"
            destructive
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              void controller.stop(service, true);
            }}
            title="Confirm stop"
          >
            Stop {service.processName} on port {String(service.port)}
            {service.workingDirectory === undefined ? "" : ` in ${service.workingDirectory}`}?
            Octant did not start this server and cannot say who did.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}

function RunningServiceRow(props: {
  readonly service: RunningService;
  readonly host?: string;
  readonly busy: boolean;
  readonly openable: boolean;
  /** Present when this window can open a page of another computer live. */
  readonly remote?: {
    readonly offer: ReturnType<typeof remoteOpenOffer>;
    readonly openLive: (mode: RemoteOpenMode) => Promise<RemoteOpenOutcome>;
  };
  /** Present when this window can forward the server's port from another computer. */
  readonly forwardPort?: () => Promise<RemoteForwardOutcome>;
  readonly onOpen: () => Promise<void>;
  readonly onStop: () => void;
  /** Present in a Home tile's slot, with the host's last refusal for this row. */
  readonly slot?: { readonly refusal?: string };
}) {
  const { service } = props;
  const [openFailed, setOpenFailed] = useState(false);
  const [liveRefusal, setLiveRefusal] = useState<string>();
  const [liveNotice, setLiveNotice] = useState<string>();
  const [liveBusy, setLiveBusy] = useState(false);
  const [forwardedPort, setForwardedPort] = useState<number>();
  const forwardPort = props.forwardPort;
  const forward = async () => {
    if (forwardPort === undefined) return;
    setLiveRefusal(undefined);
    setLiveBusy(true);
    try {
      const outcome = await forwardPort();
      if (outcome.kind === "refused") setLiveRefusal(outcome.message);
      else setForwardedPort(outcome.localPort);
    } catch {
      setLiveRefusal("Octant could not forward this port.");
    } finally {
      setLiveBusy(false);
    }
  };
  const live = props.remote?.offer?.kind === "live" ? props.remote : undefined;
  const openLive = async (mode: RemoteOpenMode) => {
    if (live === undefined) return;
    setLiveRefusal(undefined);
    setLiveBusy(true);
    try {
      const outcome = await live.openLive(mode);
      if (outcome.kind === "refused") setLiveRefusal(outcome.message);
      else if (outcome.notice !== undefined) setLiveNotice(outcome.notice);
    } catch {
      setLiveRefusal("Octant could not open this server.");
    } finally {
      setLiveBusy(false);
    }
  };
  const name = runningServiceName(service);
  const HealthIcon =
    service.health === "listening"
      ? Globe2
      : service.health === "unresponsive"
        ? CircleAlert
        : CircleHelp;
  const detail = [
    runningServiceHealthLabel(service.health),
    service.framework === undefined ? undefined : service.processName,
    service.ownership === "left-over" ? NOT_OWNED_LABEL : undefined,
    props.host,
  ].filter((part): part is string => part !== undefined);
  // In a slot the row is two lines: the name, then the one thing the person
  // most needs, a refusal before a note before the server's facts. Stacked,
  // each note a line of its own, a server stood five lines tall.
  const slotLine =
    props.slot === undefined
      ? undefined
      : (liveRefusal ??
        props.slot.refusal ??
        (openFailed ? "Octant could not open this server." : undefined) ??
        liveNotice ??
        (forwardedPort === undefined ? undefined : remoteForwardNote(forwardedPort)) ??
        (service.stop.status === "available" ? undefined : service.stop.reason));
  return (
    <div
      className="running-services__row"
      data-ownership={service.ownership}
      {...(props.slot === undefined ? {} : { "data-slot-row": "" })}
    >
      {props.slot === undefined ? (
        <div className="running-services__main">
          <span className="running-services__head">
            <span className="oct-row-label running-services__name">{name}</span>
            <span className="oct-meta oct-meta--mono">{`:${String(service.port)}`}</span>
            {/* On the name's line: as a line of its own each server stood three
              lines tall, and five of them ran the card past the fold. */}
            <span
              className="oct-meta running-services__origin"
              title={runningServiceOrigin(service)}
            >
              {runningServiceOrigin(service)}
            </span>
          </span>
          <span className="oct-meta running-services__detail">
            <HealthIcon aria-hidden="true" size={12} />
            <span className="running-services__detail-text">{detail.join(" · ")}</span>
          </span>
          {service.stop.status === "available" ? null : (
            <span className="oct-meta running-services__detail">
              <span className="running-services__detail-text" title={service.stop.reason}>
                {service.stop.reason}
              </span>
            </span>
          )}
          {props.remote?.offer?.kind === "explained" ? (
            <span className="oct-meta running-services__detail">
              <span className="running-services__detail-text">{props.remote.offer.reason}</span>
            </span>
          ) : null}
          {live === undefined ? null : (
            <span className="oct-meta running-services__detail">
              <span className="running-services__detail-text">{REMOTE_OPEN_LIMITS}</span>
            </span>
          )}
          {forwardedPort === undefined ? null : (
            <span className="oct-meta running-services__detail">
              <span className="running-services__detail-text">
                {remoteForwardNote(forwardedPort)}
              </span>
            </span>
          )}
          {liveNotice === undefined ? null : (
            <span className="oct-meta running-services__detail">
              <span className="running-services__detail-text">{liveNotice}</span>
            </span>
          )}
          {liveRefusal === undefined ? null : (
            <OctantAlert className="running-services__alert" tone="danger">
              {liveRefusal}
            </OctantAlert>
          )}
          {openFailed ? (
            <OctantAlert className="running-services__alert" tone="danger">
              Octant could not open this server.
            </OctantAlert>
          ) : null}
        </div>
      ) : (
        <div className="running-services__main">
          <span className="running-services__head">
            <span className="oct-row-label running-services__name">{name}</span>
            <span className="oct-meta oct-meta--mono">{`:${String(service.port)}`}</span>
          </span>
          <span
            className="oct-meta running-services__detail"
            {...(slotLine !== undefined &&
            (slotLine === liveRefusal || slotLine === props.slot.refusal)
              ? { role: "status" }
              : {})}
          >
            <HealthIcon aria-hidden="true" size={12} />
            <span className="running-services__detail-text" title={slotLine ?? detail.join(" · ")}>
              {slotLine ?? detail.join(" · ")}
            </span>
          </span>
        </div>
      )}
      <div className="running-services__actions">
        {live !== undefined ? (
          <>
            <OctantButton
              aria-label={`Open ${name} on port ${String(service.port)}`}
              className="window-no-drag"
              disabled={props.busy || liveBusy}
              onClick={() => void openLive("octant-browser")}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ExternalLink aria-hidden="true" size={14} />
              <span>Open</span>
            </OctantButton>
            <OctantButton
              aria-label={`Open ${name} on port ${String(service.port)} in your browser`}
              className="window-no-drag"
              disabled={props.busy || liveBusy}
              onClick={() => void openLive("default-browser")}
              size="sm"
              type="button"
              variant="ghost"
            >
              <span>Open in browser</span>
            </OctantButton>
          </>
        ) : service.openAvailable && props.openable ? (
          <OctantButton
            aria-label={`Open ${name} on port ${String(service.port)}`}
            className="window-no-drag"
            disabled={props.busy}
            onClick={() =>
              void (async () => {
                setOpenFailed(false);
                try {
                  await props.onOpen();
                } catch {
                  setOpenFailed(true);
                }
              })()
            }
            size="sm"
            type="button"
            variant="ghost"
          >
            <ExternalLink aria-hidden="true" size={14} />
            <span>Open</span>
          </OctantButton>
        ) : null}
        {forwardPort === undefined ? null : (
          <OctantButton
            aria-label={`Forward port ${String(service.port)} of ${name} to this computer`}
            className="window-no-drag"
            disabled={props.busy || liveBusy}
            onClick={() => void forward()}
            size="sm"
            type="button"
            variant="ghost"
          >
            <span>Forward port</span>
          </OctantButton>
        )}
        {service.stop.status === "available" ? (
          <OctantButton
            aria-label={`Stop ${name} on port ${String(service.port)}`}
            className="window-no-drag"
            disabled={props.busy}
            onClick={props.onStop}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Square aria-hidden="true" size={14} />
            <span>Stop</span>
          </OctantButton>
        ) : null}
      </div>
    </div>
  );
}

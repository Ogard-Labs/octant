import type { RunningService } from "@octant/contracts";
import { useState } from "react";
import { OctantButton } from "../../../ui/base/OctantButton";
import { OctantConfirmDialog } from "../../../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../../../ui/base/OctantDialogPresence";
import { CircleAlert, CircleCheck, CircleHelp, ExternalLink, Stop } from "../../../ui/icons";
import {
  NOT_OWNED_LABEL,
  REMOTE_OPEN_LIMITS,
  remoteForwardNote,
  remoteOpenOffer,
  runningServiceHealthLabel,
  runningServiceName,
  runningServiceOrigin,
  type RemoteForwardOutcome,
  type RemoteOpenMode,
  type RemoteOpenOutcome,
} from "../../runningServices";
import { useRunningServices, type RunningServicesController } from "../../useRunningServices";
import { LOADING, readyReading, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads, LocalServersReadSource } from "./sources";

/**
 * The servers listening in the host's Code Projects, each with Open and Stop
 * (confirmed where Octant does not own it), read on the Local servers
 * cadence while the page is visible.
 */
export function useLocalServersReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.services;
  const controller = useRunningServices({ client: source.client, refresh: shared.generation });
  if (source.client === undefined) {
    return { status: "unavailable", sentence: "This window cannot list local servers." };
  }
  if (controller.status === "loading") return LOADING;
  if (controller.status === "unavailable") {
    return {
      status: "failed",
      sentence: controller.unavailableMessage ?? "Octant could not check for local servers.",
    };
  }
  return readyReading(
    controller.services.map((service) => ({
      id: `service:${String(service.listenerId)}`,
      glyph: "service" as const,
      tone: "progress" as const,
      label: runningServiceHealthLabel(service.health),
      title: runningServiceName(service),
      meta: [],
      custom: () => <LocalServerRow controller={controller} service={service} source={source} />,
    })),
  );
}

/**
 * One server in its slot, with the confirmation a Stop of a server Octant
 * does not own asks for. A forward reaches `127.0.0.1:<port>` as raw TCP, so
 * it needs no web answer: a database or debug port the health probe grades
 * unresponsive still forwards. A service that answered only on `[::1]` would
 * not be the one reached, so it is not offered.
 */
function LocalServerRow(props: {
  readonly controller: RunningServicesController;
  readonly service: RunningService;
  readonly source: LocalServersReadSource;
}) {
  const { controller, service, source } = props;
  const [confirming, setConfirming] = useState(false);
  // The host's refusal of an Open or Stop names no server, so it is said on
  // the row the person last acted on.
  const [acted, setActed] = useState(false);
  const { host, openLive, forwardPort } = source;
  return (
    <>
      <LocalServerSlot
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
        openable={source.canOpen(service)}
        {...(acted && controller.failure !== undefined
          ? { refusal: controller.failure.message }
          : {})}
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

/**
 * The row itself: the name, port and where the server came from over one
 * line, and its controls at the end. The line says the one thing the person
 * most needs, a refusal before a note before why a control is withheld before
 * the server's facts. Stacked, each note a line of its own, a server stood
 * five lines tall, so what a live Open cannot do rides on its buttons.
 */
function LocalServerSlot(props: {
  readonly service: RunningService;
  readonly host?: string;
  readonly busy: boolean;
  readonly openable: boolean;
  /** The host's last refusal of an Open or Stop on this row. */
  readonly refusal?: string;
  /** Present when this window can open a page of another computer live. */
  readonly remote?: {
    readonly offer: ReturnType<typeof remoteOpenOffer>;
    readonly openLive: (mode: RemoteOpenMode) => Promise<RemoteOpenOutcome>;
  };
  /** Present when this window can forward the server's port from another computer. */
  readonly forwardPort?: () => Promise<RemoteForwardOutcome>;
  readonly onOpen: () => Promise<void>;
  readonly onStop: () => void;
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
  const origin = runningServiceOrigin(service);
  const HealthIcon =
    service.health === "listening"
      ? CircleCheck
      : service.health === "unresponsive"
        ? CircleAlert
        : CircleHelp;
  const detail = [
    runningServiceHealthLabel(service.health),
    service.framework === undefined ? undefined : service.processName,
    service.ownership === "left-over" ? NOT_OWNED_LABEL : undefined,
    props.host,
  ].filter((part): part is string => part !== undefined);
  const refused = liveRefusal ?? props.refusal;
  const line =
    refused ??
    (openFailed ? "Octant could not open this server." : undefined) ??
    liveNotice ??
    (forwardedPort === undefined ? undefined : remoteForwardNote(forwardedPort)) ??
    (service.stop.status === "available" ? undefined : service.stop.reason) ??
    (props.remote?.offer?.kind === "explained" ? props.remote.offer.reason : undefined) ??
    detail.join(" · ");
  return (
    <div className="running-services__row" data-ownership={service.ownership} data-slot-row="">
      <div className="running-services__main">
        <span className="running-services__head">
          <span className="oct-row-label running-services__name">{name}</span>
          <span className="oct-meta oct-meta--mono">{`:${String(service.port)}`}</span>
          <span className="oct-meta running-services__origin" title={origin}>
            {origin}
          </span>
        </span>
        <span
          className="oct-meta running-services__detail"
          {...(refused === undefined ? {} : { role: "status" })}
        >
          <HealthIcon aria-hidden="true" size={16} />
          <span className="running-services__detail-text" title={line}>
            {line}
          </span>
        </span>
      </div>
      <div className="running-services__actions">
        {live !== undefined ? (
          <>
            <OctantButton
              aria-label={`Open ${name} on port ${String(service.port)}`}
              className="window-no-drag"
              disabled={props.busy || liveBusy}
              onClick={() => void openLive("octant-browser")}
              size="sm"
              title={REMOTE_OPEN_LIMITS}
              type="button"
              variant="ghost"
            >
              <ExternalLink aria-hidden="true" size={16} />
              <span>Open</span>
            </OctantButton>
            <OctantButton
              aria-label={`Open ${name} on port ${String(service.port)} in your browser`}
              className="window-no-drag"
              disabled={props.busy || liveBusy}
              onClick={() => void openLive("default-browser")}
              size="sm"
              title={REMOTE_OPEN_LIMITS}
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
            <ExternalLink aria-hidden="true" size={16} />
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
            <Stop aria-hidden="true" size={16} />
            <span>Stop</span>
          </OctantButton>
        ) : null}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { failureMessage } from "../lib/failureMessage";
import { SettingAnchor, SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import type {
  HubAdministrationBridge,
  RemoteAccessAdministrationBridge,
} from "../shell/hostBridge";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { field, useHubEntranceAction, type HubRequest } from "./hubEntranceAction";
import HubDeviceRelaySection, { readRelay } from "./HubDeviceRelaySection";
import {
  HubPublicEntranceSection,
  PUBLIC_ENTRANCE_INTRO,
  PUBLIC_ENTRANCE_REFUSALS,
  readPublicEntrance,
  type PublicEntranceView,
} from "./HubPublicEntranceSection";
import HubVisitorLinksSection from "./HubVisitorLinksSection";
import HubWebhooksSection, { readWebhooks } from "./HubWebhooksSection";
import { readVisitors } from "./VisitorLinks";

/**
 * The Public entrance section of Settings › Experimental: this computer's
 * one narrow door to the internet, and the visitor links, webhooks and device
 * relay behind it, which appear once the door is open. It reads the same
 * loopback status as the linked computers' settings and loads as its own chunk
 * with those screens, since the main one has no room for them.
 *
 * A window that cannot administer the entrance keeps the switch's row and
 * says why, so Settings search still lands on it.
 */
export interface PublicEntranceSettingsSectionProps {
  /** A Nightly client window: Octant sets the entrance up, so no bridge is given. */
  readonly managedInOctant?: boolean;
  /** The loopback administration routes; absent in a paired browser. */
  readonly hub?: HubAdministrationBridge;
  /** Names this computer's paired devices for the relay's list. */
  readonly devices?: Pick<RemoteAccessAdministrationBridge, "getRemoteDeviceInventory">;
  /** Thread titles by `mode:threadId`, for the visitor links list. */
  readonly threadTitles?: ReadonlyMap<string, string>;
  readonly focusedSetting?: string;
  readonly now?: () => number;
}

interface EntranceStatus {
  readonly entrance?: PublicEntranceView;
  /** Each lazy screen reads its own part of the status body. */
  readonly webhooks: unknown;
  readonly relay: unknown;
  readonly visitors: unknown;
}

function readEntranceStatus(body: unknown): EntranceStatus | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const entrance = readPublicEntrance(field(body, "publicEntrance"));
  return {
    ...(entrance === undefined ? {} : { entrance }),
    webhooks: field(body, "webhooks"),
    relay: field(body, "relay"),
    visitors: field(body, "visitors"),
  };
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const READ_FAILED = "Octant could not read the public entrance.";
const NO_BRIDGE: HubRequest = async () => ({ status: 503, body: undefined });

export default function PublicEntranceSettingsSection(props: PublicEntranceSettingsSectionProps) {
  const request = props.hub?.hubAdministrationRequest ?? NO_BRIDGE;
  const requestRef = useRef(request);
  requestRef.current = request;
  const stableRequest = useCallback<HubRequest>(
    (operation, body) =>
      body === undefined ? requestRef.current(operation) : requestRef.current(operation, body),
    [],
  );
  const action = useHubEntranceAction(stableRequest);
  /**
   * The last good read stays beside a later failure: a screen below may be
   * showing a secret the host mints once, and dropping it would lose it.
   */
  const [loaded, setLoaded] = useState<{
    readonly status?: EntranceStatus;
    readonly error?: string;
  }>({});
  const present = props.hub !== undefined;

  const refresh = useCallback(async () => {
    const failed = (error: string) => setLoaded((previous) => ({ ...previous, error }));
    try {
      const reply = await stableRequest("status");
      const status = reply.status === 200 ? readEntranceStatus(reply.body) : undefined;
      if (status === undefined) failed(READ_FAILED);
      else setLoaded({ status });
    } catch (error) {
      failed(failureMessage(error, READ_FAILED));
    }
  }, [stableRequest]);

  useEffect(() => {
    if (present) void refresh();
  }, [present, refresh]);

  const [deviceNames, setDeviceNames] = useState(NO_NAMES);
  const inventory = props.devices?.getRemoteDeviceInventory;
  useEffect(() => {
    let closed = false;
    // A device the inventory cannot name reads as "A paired device".
    void inventory?.().then(
      (devices) => {
        if (!closed) {
          setDeviceNames(
            new Map(devices.map((device) => [String(device.deviceId), device.deviceLabel])),
          );
        }
      },
      () => undefined,
    );
    return () => {
      closed = true;
    };
    // The bridge is one object per window; its methods are read once.
  }, [inventory === undefined]);

  const change = async (
    operation: "public" | "public-funnel",
    body: unknown,
    failure: string,
    success: string,
  ) => {
    const reply = await action.run(operation, body, "changed", failure, PUBLIC_ENTRANCE_REFUSALS);
    if (reply !== undefined) action.say({ kind: "success", text: success });
    await refresh();
  };

  // A failed first read leaves no status; the rows still show, saying why.
  const status = loaded.status;
  if (present && status === undefined && loaded.error === undefined) {
    return (
      <SettingsSection title="Public entrance">
        <SettingsState kind="loading">Reading the public entrance…</SettingsState>
      </SettingsSection>
    );
  }
  const entrance = status?.entrance;
  // What the entrance offers appears once it is open.
  const services = entrance?.enabled === true;
  const unavailable = props.managedInOctant
    ? "Managed in Octant. The public entrance is set up in the Octant app."
    : !present
      ? "Set this up in the Octant app or with octant public on the computer itself."
      : status === undefined
        ? "Octant could not read this computer's public entrance."
        : "This computer does not report its public entrance, so check its version.";
  // A link to a row that is not drawn (a service while the entrance is
  // closed, a choice this window cannot make) lands on the entrance's switch.
  const notDrawn = [
    ...(services ? [] : ["hub-visitor-links", "hub-webhook-endpoints", "hub-device-relay"]),
    ...(entrance === undefined ? ["hub-public-funnel"] : []),
  ];
  const focusedHere = notDrawn.includes(props.focusedSetting ?? "")
    ? "hub-public-entrance"
    : props.focusedSetting;
  const focused = (settingId: string) => focusedHere === settingId;
  const clock = props.now === undefined ? {} : { now: props.now };

  return (
    <section
      aria-label="Public entrance"
      className="settings-section settings-section-stack"
      id="settings-public-entrance"
    >
      {entrance === undefined ? (
        <SettingsSection description={PUBLIC_ENTRANCE_INTRO} title="Public entrance">
          <div className="setgroup">
            <UnavailableRow
              focused={focused("hub-public-entrance")}
              label="Open the public entrance"
              reason={unavailable}
              settingId="hub-public-entrance"
              toggle
            />
          </div>
        </SettingsSection>
      ) : (
        <HubPublicEntranceSection
          busy={action.busy}
          focusedSetting={focusedHere}
          onEntrance={(on) =>
            void change(
              "public",
              { enabled: on },
              on
                ? "Octant could not open the public entrance."
                : "Octant could not close the public entrance.",
              on
                ? "Public entrance is open on this computer. Turn on Funnel, or point your own front at it."
                : "Public entrance is closed.",
            )
          }
          onFunnel={(on) =>
            void change(
              "public-funnel",
              on ? { enabled: true, port: 443 } : { enabled: false },
              on ? "Octant could not turn Funnel on." : "Octant could not turn Funnel off.",
              on ? "Funnel carries the public entrance on port 443." : "Funnel is off.",
            )
          }
          view={entrance}
        />
      )}
      {action.notice === undefined ? null : (
        <SettingsState kind={action.notice.kind}>{action.notice.text}</SettingsState>
      )}
      {loaded.error === undefined ? null : (
        <SettingsState kind="error">{loaded.error}</SettingsState>
      )}
      {services && status !== undefined && readVisitors(status.visitors) !== undefined ? (
        <SettingAnchor focused={focused("hub-visitor-links")} settingId="hub-visitor-links">
          <HubVisitorLinksSection
            body={status.visitors}
            onChanged={refresh}
            request={stableRequest}
            threadTitles={props.threadTitles ?? NO_NAMES}
            {...clock}
          />
        </SettingAnchor>
      ) : null}
      {services && status !== undefined && readWebhooks(status.webhooks) !== undefined ? (
        <SettingAnchor focused={focused("hub-webhook-endpoints")} settingId="hub-webhook-endpoints">
          <HubWebhooksSection
            body={status.webhooks}
            onChanged={refresh}
            request={stableRequest}
            {...clock}
          />
        </SettingAnchor>
      ) : null}
      {services && status !== undefined && readRelay(status.relay) !== undefined ? (
        <SettingAnchor focused={focused("hub-device-relay")} settingId="hub-device-relay">
          <HubDeviceRelaySection
            body={status.relay}
            deviceNames={deviceNames}
            onChanged={refresh}
            request={stableRequest}
          />
        </SettingAnchor>
      ) : null}
    </section>
  );
}

function UnavailableRow(props: {
  readonly settingId: string;
  readonly label: string;
  readonly reason: string;
  readonly focused: boolean;
  readonly toggle?: boolean;
}) {
  return (
    <SettingRow
      description={props.reason}
      focused={props.focused}
      label={props.label}
      scope="host"
      settingId={props.settingId}
    >
      {props.toggle === true ? (
        <OctantSwitch
          checked={false}
          disabled
          label={props.label}
          onCheckedChange={() => undefined}
        />
      ) : null}
    </SettingRow>
  );
}

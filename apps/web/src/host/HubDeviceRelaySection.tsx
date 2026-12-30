import { SettingsSection, SettingsState } from "../settings/primitives";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { field, list, useHubEntranceAction, type HubRequest } from "./hubEntranceAction";

/**
 * Settings › Experimental › Public entrance › Device relay: the switch that
 * lets this computer's paired devices reach it through the public entrance,
 * and which of them may. The entrance carries only ciphertext. Loaded as its
 * own chunk (hub-and-spokes.md, Your own devices through the public entrance).
 */

interface RelayView {
  readonly enabled: boolean;
  readonly tunnels: number;
  readonly devices: ReadonlyArray<{ readonly deviceId: string; readonly allowed: boolean }>;
}

export function readRelay(value: unknown): RelayView | undefined {
  const hub = field(value, "hub");
  const enabled = field(hub, "enabled");
  if (typeof enabled !== "boolean") return undefined;
  const tunnels = field(hub, "tunnels");
  return {
    enabled,
    tunnels: typeof tunnels === "number" ? tunnels : 0,
    devices: list(field(value, "devices")).flatMap((entry) => {
      const deviceId = field(entry, "deviceId");
      return typeof deviceId === "string"
        ? [{ deviceId, allowed: field(entry, "allowed") === true }]
        : [];
    }),
  };
}

const REFUSALS: Readonly<Record<string, string>> = {
  "unknown-device": "That device is no longer paired with this computer.",
};

export default function HubDeviceRelaySection(props: {
  readonly request: HubRequest;
  /** The status body's `relay` part, read here so the parsing loads with this chunk. */
  readonly body: unknown;
  /** This computer's paired devices' names, by device id. */
  readonly deviceNames: ReadonlyMap<string, string>;
  readonly onChanged: () => Promise<void>;
}) {
  const view = readRelay(props.body);
  const action = useHubEntranceAction(props.request);
  if (view === undefined) return null;

  const setRelay = async (on: boolean) => {
    const body = await action.run(
      "relay",
      { enabled: on },
      "changed",
      on
        ? "Octant could not turn the device relay on."
        : "Octant could not turn the device relay off.",
    );
    if (body !== undefined) {
      action.say({
        kind: "success",
        text: on
          ? "Device relay is on. Only devices you allow can connect."
          : "Device relay is off. Every open relay ended.",
      });
    }
    await props.onChanged();
  };

  const allow = async (deviceId: string, name: string, allowed: boolean) => {
    const body = await action.run(
      "relay-device",
      { deviceId, allowed },
      "changed",
      "Octant could not change that device.",
      REFUSALS,
    );
    if (body !== undefined) {
      action.say({
        kind: "success",
        text: allowed
          ? `${name} may reach this computer through the relay.`
          : `${name} no longer comes through the relay. Its open relays ended.`,
      });
    }
    await props.onChanged();
  };

  return (
    <SettingsSection
      description="Lets your paired devices reach this computer through the public entrance."
      title="Device relay"
    >
      <div className="setgroup">
        <div className="setrow">
          <span className="setrow-label">Device relay</span>
          <p className="setrow-hint">
            {`Relay encrypted traffic to this computer. Open connections · ${view.tunnels}`}
          </p>
          <div className="setrow-control">
            <OctantSwitch
              checked={view.enabled}
              disabled={action.busy}
              label="Device relay"
              onCheckedChange={(on) => void setRelay(on)}
            />
          </div>
        </div>
      </div>
      <p className="setrow-hint">
        {view.enabled
          ? "Choose which paired devices may use the relay."
          : "Turn on Device relay to allow a paired device."}
      </p>
      {view.devices.length === 0 ? (
        <SettingsState kind="empty">No devices are paired with this computer.</SettingsState>
      ) : (
        <ul aria-label="Devices through the relay" className="setgroup">
          {view.devices.map((device) => {
            const name = props.deviceNames.get(device.deviceId) ?? "A paired device";
            return (
              <li className="setrow" key={device.deviceId}>
                <span className="setrow-label">{name}</span>
                <p className="setrow-hint">
                  {device.allowed ? "Comes through the relay" : "Private network only"}
                </p>
                <div className="setrow-control">
                  <OctantSwitch
                    checked={device.allowed}
                    disabled={action.busy || (!view.enabled && !device.allowed)}
                    label={`Let ${name} through the relay`}
                    onCheckedChange={(on) => void allow(device.deviceId, name, on)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {action.notice === undefined ? null : (
        <SettingsState kind={action.notice.kind}>{action.notice.text}</SettingsState>
      )}
    </SettingsSection>
  );
}

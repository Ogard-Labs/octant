import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { AutomationNotificationDeliveryStatus } from "@octant/contracts";
import {
  AutomationNotificationClientFailure,
  type AutomationNotificationClient,
} from "@octant/client-runtime/automation-notification-client";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { HostValueRows } from "./HostValueRows";
import { OctantSwitch } from "../ui/base/OctantSwitch";

/**
 * Host Settings → Automation notifications. Opt-in preferences plus honest
 * enabled/unavailable delivery status. Never surfaces tokens or provider
 * credentials; credentialed APNs/FCM remains a named host residual.
 */
export interface AutomationNotificationSettingsProps {
  readonly client: AutomationNotificationClient;
  /** A Settings deep link or search result landed on the Notifications row. */
  readonly focused?: boolean;
  /** Says whether the row stands: not before it is read, nor where that failed. */
  readonly onRowShownChange?: (shown: boolean) => void;
}

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly status: AutomationNotificationDeliveryStatus };

export function AutomationNotificationSettings(props: AutomationNotificationSettingsProps) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setState((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    try {
      const status = await props.client.status();
      setState({ kind: "ready", status });
    } catch (error) {
      setState({
        kind: "error",
        message:
          error instanceof AutomationNotificationClientFailure
            ? error.message
            : "Automation notification settings are unavailable.",
      });
    }
  }, [props.client]);

  useEffect(() => {
    void load();
  }, [load]);

  const { onRowShownChange } = props;
  const rowShown = state.kind === "ready";
  useLayoutEffect(() => {
    onRowShownChange?.(rowShown);
    return () => onRowShownChange?.(false);
  }, [onRowShownChange, rowShown]);

  const toggleEnabled = async () => {
    if (state.kind !== "ready" || saving) return;
    setSaving(true);
    setMessage(undefined);
    const current = state.status.preferences;
    try {
      await props.client.update({
        enabled: !current.enabled,
        waiting: current.waiting,
        approvalNeeded: current.approvalNeeded,
        failure: current.failure,
        completion: current.completion,
        expectedVersion: current.version,
      });
      await load();
    } catch (error) {
      if (error instanceof AutomationNotificationClientFailure && error.code === "conflict") {
        setMessage("Your notification choices changed in another window. Reading them again.");
        await load();
      } else {
        setMessage(
          error instanceof AutomationNotificationClientFailure
            ? error.message
            : "Octant could not save your notification choices.",
        );
      }
    } finally {
      setSaving(false);
    }
  };

  if (state.kind === "loading") {
    return (
      <section aria-label="Automation notifications" className="host-settings__notifications">
        <p role="status">Loading automation notification settings…</p>
      </section>
    );
  }

  if (state.kind === "error") {
    return (
      <section aria-label="Automation notifications" className="host-settings__notifications">
        <OctantAlert tone="warning">{state.message}</OctantAlert>
        <OctantButton onClick={() => void load()} type="button" variant="secondary">
          Retry
        </OctantButton>
      </section>
    );
  }

  const { status } = state;
  // One Delivery row: "Provider delivery: Unavailable" over "Delivery:
  // Unavailable" said one thing twice.
  const deliveryLabel =
    status.providerDelivery === "unavailable"
      ? "Not set up"
      : status.deliveryEnabled
        ? "On"
        : "Off";

  return (
    <SettingsSection className="host-settings__notifications" title="Automation notifications">
      {/* One card: the switch, what delivery looks like now as ordinary rows,
          and, when push is not set up, that notice as the card's last row. */}
      <div className="setgroup">
        <SettingRow
          // The section's introduction is the row's sentence: above the group
          // it stood loose, and "Notifications" repeated the section's title.
          description="Sends a notification when an automation needs you, fails or finishes."
          more="A notification never carries prompts, files, credentials or access."
          focused={props.focused === true}
          label="Send automation updates"
          scope="host"
          settingId="host-automation-notifications"
        >
          <OctantSwitch
            checked={status.preferences.enabled}
            disabled={saving}
            label="Automation notifications"
            onCheckedChange={() => void toggleEnabled()}
          />
        </SettingRow>
        {/* With push set up and no phone registered, "Off" and "0" read as two
            settings that could not be pressed; one line says what to do. */}
        {status.providerDelivery === "available" && status.registeredDestinationCount === 0 ? (
          <OctantAlert layout="row">
            No phone gets them yet. When phone notifications are on above, pair your phone and turn
            them on in the Octant app.
          </OctantAlert>
        ) : (
          <HostValueRows
            rows={[
              { label: "Delivery", value: deliveryLabel },
              { label: "Devices set up to receive them", value: status.registeredDestinationCount },
            ]}
          />
        )}
        {status.providerDelivery === "unavailable" ? (
          <OctantAlert layout="row">
            Push notifications are not set up on this computer, so none are sent. Your choice is
            saved.
          </OctantAlert>
        ) : null}
      </div>
      {message === undefined ? null : (
        <p className="settings-section-line" role="status">
          {message}
        </p>
      )}
    </SettingsSection>
  );
}

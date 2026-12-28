import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RefreshCw } from "../ui/icons";
import {
  readMicrophonePreference,
  subscribeMicrophonePreference,
  writeMicrophonePreference,
} from "./microphonePreference";

const SYSTEM_DEFAULT = "system-default";
const MISSING = "missing";

interface AudioInput {
  readonly deviceId: string;
  readonly label: string;
}

/**
 * Lists this computer's microphones and remembers the one dictation records
 * from on this computer. Chromium lists the default and communications
 * pseudo-devices beside the real ones; they are left out, because System
 * default already means the first and the second is a role, not a microphone.
 */
export function MicrophonePicker(props: {
  /** Lays out the control and what there is to say about it; one under the other when absent. */
  readonly layout?: (control: ReactNode, note: ReactNode) => ReactNode;
}) {
  const preferred = useSyncExternalStore(
    subscribeMicrophonePreference,
    readMicrophonePreference,
    () => undefined,
  );
  const [inputs, setInputs] = useState<ReadonlyArray<AudioInput> | undefined>(undefined);
  // Before the microphone is allowed, some browsers list inputs with no id
  // at all, which cannot be chosen; the row then says how to reveal them.
  const [hidden, setHidden] = useState(false);
  const supported =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.enumerateDevices === "function";

  const refresh = useCallback(async () => {
    if (!supported) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setHidden(
        devices.some((device) => device.kind === "audioinput" && device.deviceId.length === 0),
      );
      setInputs(
        devices
          .filter(
            (device) =>
              device.kind === "audioinput" &&
              device.deviceId.length > 0 &&
              device.deviceId !== "default" &&
              device.deviceId !== "communications",
          )
          .map((device, index) => ({
            deviceId: device.deviceId,
            label: device.label.length > 0 ? device.label : `Microphone ${String(index + 1)}`,
          })),
      );
    } catch {
      setInputs([]);
    }
  }, [supported]);

  useEffect(() => {
    if (!supported) return undefined;
    void refresh();
    const onChange = () => void refresh();
    const media = navigator.mediaDevices;
    media.addEventListener?.("devicechange", onChange);
    return () => media.removeEventListener?.("devicechange", onChange);
  }, [refresh, supported]);

  const layout =
    props.layout ??
    ((control: ReactNode, note: ReactNode) => (
      <div className="voice-settings__choice">
        {control}
        {note === undefined ? null : <p className="provider-settings__field-guidance">{note}</p>}
      </div>
    ));
  if (!supported) return layout(null, "This browser cannot list microphones.");

  const missing =
    preferred !== undefined &&
    inputs !== undefined &&
    !inputs.some((input) => input.deviceId === preferred);
  const unnamed =
    inputs !== undefined && inputs.some((input) => input.label.startsWith("Microphone "));
  const options = [
    { id: SYSTEM_DEFAULT, label: "System default" },
    ...(inputs ?? []).map((input) => ({ id: input.deviceId, label: input.label })),
    ...(missing ? [{ id: MISSING, label: "Chosen microphone (not connected)" }] : []),
  ];
  const selected = preferred === undefined ? SYSTEM_DEFAULT : missing ? MISSING : preferred;

  return layout(
    <div className="voice-settings__test-controls">
      {/* Refresh sits before the select, so the select ends on the
            controls' edge like every other select on the page. */}
      <OctantButton
        aria-label="Refresh microphones"
        onClick={() => void refresh()}
        size="icon"
        title="Refresh microphones"
        type="button"
        variant="ghost"
      >
        <RefreshCw aria-hidden="true" size={16} />
      </OctantButton>
      <OctantSelectField
        aria-label="Microphone"
        className="settings-view__select window-no-drag"
        onValueChange={(value) => {
          if (value === MISSING) return;
          writeMicrophonePreference(value === SYSTEM_DEFAULT ? undefined : value);
        }}
        options={options}
        value={selected}
      />
    </div>,
    missing ? (
      <span role="status">That microphone is not connected, so the system default is used.</span>
    ) : unnamed || hidden ? (
      "Press Record below once and allow the microphone, and its name shows here."
    ) : undefined,
  );
}

import type { ReactNode } from "react";
import type { RemotePendingPairingRequest } from "@octant/contracts/desktop-bridge";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import "./deviceRows.css";

/**
 * Paired devices and pairing requests as Settings rows: one card, a row per
 * device with its name opening the row, its state and where it connects from
 * under it, and its controls at the trailing edge. The host's pairing requests
 * and a paired browser's Computer settings draw them; a full-width select and
 * a wrap of buttons repeated the device's name ("Rename Living room laptop")
 * on screen (maintainer request, 2026-11-29). The name is repeated only in the
 * controls' accessible names.
 *
 * The card is drawn here rather than by the Settings section recipe because a
 * paired browser shows these rows outside the Settings window.
 */
export function DeviceRows(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <ul aria-label={props.label} className="device-rows">
      {props.children}
    </ul>
  );
}

export function PairingRequestRow(props: {
  readonly request: RemotePendingPairingRequest;
  /** What the page calls the request; the device's own name without one. */
  readonly name?: string;
  readonly children: ReactNode;
}) {
  const { request } = props;
  const display = useSettingsDisplay();
  return (
    <DeviceRow
      name={props.name ?? request.deviceLabel}
      detail={display.text(request.origin, "host")}
      identifier={
        <>
          Comparison code
          <strong className="device-row__code" dir="ltr">
            {request.comparisonCode.replace(/^(\d{3})(\d{3})$/, "$1 $2")}
          </strong>
          <OctantCollapsible summary="Device key fingerprint" chevronSize={12}>
            <code dir="ltr">{request.deviceKeyFingerprint}</code>
          </OctantCollapsible>
        </>
      }
    >
      {props.children}
    </DeviceRow>
  );
}

export function DeviceRow(props: {
  readonly name: ReactNode;
  /** One meta line: where it connects from, when it was last seen, its state. */
  readonly detail?: ReactNode;
  /** Pairing information stays with the requesting device and host. */
  readonly identifier?: ReactNode;
  /** The row's controls, at the trailing edge. */
  readonly children?: ReactNode;
}) {
  return (
    <li className="device-row">
      <div className="device-row__text">
        <span className="device-row__name">{props.name}</span>
        {props.detail === undefined ? null : (
          <span className="device-row__detail">{props.detail}</span>
        )}
        {props.identifier === undefined ? null : (
          <div className="device-row__identifier">{props.identifier}</div>
        )}
      </div>
      {props.children === undefined ? null : (
        <div className="device-row__controls">{props.children}</div>
      )}
    </li>
  );
}

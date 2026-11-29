import type { ReactNode } from "react";
import "./deviceRows.css";

/**
 * Paired devices and pairing requests as Settings rows: one card, a row per
 * device with its name opening the row, its state and where it connects from
 * under it, and its controls at the trailing edge. The host's Remote access
 * page and a paired browser's Computer settings draw the same rows; both were
 * a bare label over a full-width select and a wrap of buttons that repeated
 * the device's name ("Rename Living room laptop") on screen (maintainer
 * request, 2026-11-29). The name is repeated only in the controls' accessible
 * names.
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

export function DeviceRow(props: {
  readonly name: ReactNode;
  /** One meta line: where it connects from, when it was last seen, its state. */
  readonly detail?: ReactNode;
  /** A second meta line in the code face: a comparison code, a key fingerprint. */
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
          <span className="device-row__identifier">{props.identifier}</span>
        )}
      </div>
      {props.children === undefined ? null : (
        <div className="device-row__controls">{props.children}</div>
      )}
    </li>
  );
}

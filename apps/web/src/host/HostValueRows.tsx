import type { ReactNode } from "react";

/**
 * Read-only facts drawn as ordinary Settings rows: the label in the row
 * label's ink on the left and the value at the row's end, inside the caller's
 * `.setgroup`, so a page's facts read like its other rows and not as small
 * grey labels in a card of their own.
 */
export function HostValueRows(props: {
  readonly rows: ReadonlyArray<{ readonly label: string; readonly value: ReactNode }>;
}) {
  return (
    <>
      {props.rows.map((row) => (
        <div className="setrow setrow--fact" key={row.label}>
          <span className="setrow-label">{row.label}</span>
          <div className="setrow-control">
            <span className="host-settings__fact-value">{row.value}</span>
          </div>
        </div>
      ))}
    </>
  );
}

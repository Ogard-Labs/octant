import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useBehindSettings } from "../shell/SettingsStage";
import { watchHomeGround } from "./homeGround";

/**
 * Home's sections in their two columns, the side one under the main one where
 * the pane is narrow. A column with nothing in it is not drawn. The outline
 * and the page draw this one shape.
 */
export function HomeColumns(props: {
  readonly main: ReadonlyArray<ReactNode>;
  readonly side: ReadonlyArray<ReactNode>;
  /** Nothing waits, works or has finished: the drawn ground stands behind the page. */
  readonly quiet?: boolean;
  /** What a quiet page with nothing in either column says instead. */
  readonly empty?: ReactNode;
}) {
  const { main, side } = props;
  // Settings stands over Home, and the ground a quiet Home is open to goes with it.
  const covered = useBehindSettings();
  const quiet = props.quiet === true && !covered;
  const columns = useRef<HTMLDivElement>(null);
  // An empty page and one with sections are two elements, so the ground is told
  // again when one takes the other's place.
  const empty = main.length === 0 && side.length === 0;
  useLayoutEffect(() => {
    if (!quiet || columns.current === null) return;
    return watchHomeGround(columns.current);
  }, [quiet, empty]);
  if (empty) {
    return props.quiet === true ? (
      <div className="home-columns" data-quiet={quiet ? "" : undefined} ref={columns}>
        {props.empty}
      </div>
    ) : null;
  }
  return (
    <div
      className="home-columns"
      data-columns={main.length === 0 ? "side" : side.length === 0 ? "main" : "both"}
      data-quiet={quiet ? "" : undefined}
      ref={columns}
    >
      {main.length === 0 ? null : <div className="home-columns__main">{main}</div>}
      {side.length === 0 ? null : <div className="home-columns__side">{side}</div>}
    </div>
  );
}

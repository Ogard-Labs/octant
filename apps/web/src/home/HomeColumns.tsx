import type { HomeSectionWidth } from "@octant/contracts/shell";
import { useLayoutEffect, useRef, type DragEventHandler, type ReactNode } from "react";
import { useBehindSettings } from "../shell/SettingsStage";

/** What stands at one place in the main column: a section, and a line that says what it lacks. */
export interface HomeMainPart {
  readonly id: string;
  /** Absent is a full line. */
  readonly width?: HomeSectionWidth | undefined;
  readonly node: ReactNode;
}

/**
 * Home's sections in their two columns, the side one under the main one where
 * the pane is narrow. A column with nothing in it is not drawn. The outline
 * and the page draw this one shape.
 */
export function HomeColumns(props: {
  readonly main: ReadonlyArray<HomeMainPart>;
  readonly side: ReadonlyArray<ReactNode>;
  /**
   * Nothing waits, works or has finished: the drawn ground stands behind the
   * page, and this keeps it clear of the words. The page hands it over, because
   * the outline draws these columns at start-up, where the ground's own code and
   * stylesheet have nothing to do.
   */
  readonly watchGround?: ((columns: HTMLElement) => () => void) | undefined;
  /** While Home is arranged, a drag over the main column, in the room its lines leave too. */
  readonly onDragOver?: DragEventHandler<HTMLElement> | undefined;
  readonly onDrop?: DragEventHandler<HTMLElement> | undefined;
  /** What a quiet page with nothing in either column says instead. */
  readonly empty?: ReactNode;
}) {
  const { main, side } = props;
  // Settings stands over Home, and the ground a quiet Home is open to goes with it.
  const covered = useBehindSettings();
  const watchGround = covered ? undefined : props.watchGround;
  const quiet = watchGround === undefined ? undefined : "";
  const columns = useRef<HTMLDivElement>(null);
  // An empty page and one with sections are two elements, so the ground is told
  // again when one takes the other's place.
  const empty = main.length === 0 && side.length === 0;
  useLayoutEffect(() => {
    if (watchGround === undefined || columns.current === null) return;
    return watchGround(columns.current);
  }, [watchGround, empty]);
  if (empty) {
    return props.watchGround === undefined ? null : (
      <div className="home-columns" data-quiet={quiet} ref={columns}>
        {props.empty}
      </div>
    );
  }
  return (
    <div
      className="home-columns"
      data-columns={main.length === 0 ? "side" : side.length === 0 ? "main" : "both"}
      data-quiet={quiet}
      ref={columns}
    >
      {main.length === 0 ? null : (
        <div className="home-columns__main" onDragOver={props.onDragOver} onDrop={props.onDrop}>
          {main.map(({ id, width, node }) => (
            <div className="home-columns__part" data-width={width} key={id}>
              {node}
            </div>
          ))}
        </div>
      )}
      {side.length === 0 ? null : <div className="home-columns__side">{side}</div>}
    </div>
  );
}

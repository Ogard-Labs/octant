import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** `octant.css` wraps a start screen's line in a `composer-under` container this wide or less. */
const WRAPS_AT = 600;

/**
 * How a new thread runs, at the end of a start screen's line. What an option
 * opens (`details`) stands before the option, so turning it on moves nothing
 * at the line's end. Where the line wraps it starts at the left, and the
 * details stand last for the same reason. They move in the document and not
 * only on screen, so the keyboard and a screen reader meet them where they stand.
 */
export function ComposerStartChoices(props: {
  readonly details: ReactNode;
  readonly options: ReactNode;
  readonly access: ReactNode;
}) {
  const line = useRef<HTMLDivElement>(null);
  const [wraps, setWraps] = useState(false);
  useLayoutEffect(() => {
    const frame = line.current?.closest(".composer-frame");
    if (frame == null || typeof ResizeObserver === "undefined") return;
    const read = (width: number) => setWraps(width > 0 && width <= WRAPS_AT);
    const style = getComputedStyle(frame);
    read(
      frame.clientWidth -
        (Number.parseFloat(style.paddingLeft) || 0) -
        (Number.parseFloat(style.paddingRight) || 0),
    );
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) read(entry.contentRect.width);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  const details = <Fragment key="details">{props.details}</Fragment>;
  const choices = [
    <Fragment key="options">{props.options}</Fragment>,
    <Fragment key="access">{props.access}</Fragment>,
  ];
  return (
    <div className="composer-row__how" ref={line}>
      {wraps ? [...choices, details] : [details, ...choices]}
    </div>
  );
}

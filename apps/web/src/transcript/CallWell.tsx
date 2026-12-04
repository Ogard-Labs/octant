import { useLayoutEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * The call an approval gates, in the card's well. A long command shows its
 * first three lines and offers the rest, so the answers stay in reach; what
 * the person says yes to is always one press from being read whole.
 */
export function CallWell(props: { readonly command: string }) {
  const code = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const element = code.current;
    if (element === null || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.command, open]);
  return (
    // A group carries the name: a name on the code element itself is not one
    // assistive technology has to read.
    <div
      aria-label="The call it asks about"
      className="approval-row__well"
      data-open={open ? "true" : "false"}
      role="group"
    >
      <code ref={code}>{props.command}</code>
      {cut || open ? (
        <OctantButton
          aria-expanded={open}
          className="approval-row__well-toggle"
          onClick={() => setOpen(!open)}
          size="xs"
          type="button"
          variant="ghost"
        >
          {open ? "Show less" : "Show all"}
        </OctantButton>
      ) : null}
    </div>
  );
}

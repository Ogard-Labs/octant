import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StaticMarkdown } from "../markdown/Markdown";
import { AskCopy } from "../ui/base/OctantApprovalCard";
import { planDocument } from "./planDocument";

/**
 * The plan an agent proposes, drawn as a reply is, or exactly as written where
 * a drawing would leave something out. It takes the keyboard to scroll, and
 * nothing inside it can be pressed; Copy beside it gives the plan's own text.
 * The well can end between two paragraphs, so it says when the plan goes on.
 */
export const PlanView = memo(function PlanView(props: { readonly plan: string }) {
  const tree = useMemo(() => planDocument(props.plan), [props.plan]);
  const region = useRef<HTMLDivElement>(null);
  const [reach, setReach] = useState<"whole" | "more" | "end">("whole");
  useLayoutEffect(() => {
    const element = region.current;
    if (element === null) return;
    const measure = () => {
      const hidden = element.scrollHeight - element.clientHeight;
      setReach(hidden <= 1 ? "whole" : element.scrollTop < hidden - 1 ? "more" : "end");
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    // The text too: code takes its colours, and the window its fonts, later.
    observer?.observe(element);
    if (element.firstElementChild !== null) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [tree]);
  return (
    <div className="provider-level-change__well">
      <div
        aria-label="Proposed plan"
        className="provider-level-change__plan"
        data-as-written={tree === undefined ? "true" : undefined}
        ref={region}
        role="region"
        tabIndex={0}
      >
        {tree === undefined ? (
          props.plan
        ) : (
          <StaticMarkdown className="thread-rich-text" tree={tree} />
        )}
      </div>
      <AskCopy label="proposed plan" text={props.plan} />
      {reach === "whole" ? null : (
        // For the eye alone: a screen reader reads the region past its edge.
        <p aria-hidden="true" className="provider-level-change__more">
          {reach === "more" ? "More below" : null}
        </p>
      )}
    </div>
  );
});

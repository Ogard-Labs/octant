import type { ComponentProps } from "react";
import { cn } from "../shadcn/utils";
import { OctantButton } from "./OctantButton";

// Its own module, apart from the card, because a waiting request's row in
// Needs you and Inbox answers with it, and that row loads with the window
// while the card and its stylesheet load only when something asks.

/**
 * One answer to an ask (maintainer decision, 2026-12-03): the way out has an
 * edge, the answer that proceeds is the ink, and a further choice between them
 * (such as "Remember for this Project") is quiet. Every answer is a full
 * 28px button at least 72px wide, so it reads as a button and not a tag. The
 * accent is never an answer's colour.
 */
export function AskAnswer(
  props: Omit<ComponentProps<typeof OctantButton>, "variant" | "size"> & {
    readonly tone: "way-out" | "proceed" | "quiet";
  },
) {
  const { tone, className, ...rest } = props;
  return (
    <OctantButton
      {...rest}
      className={cn("ask-card__answer", className)}
      data-ask-answer={tone}
      size="default"
      type={rest.type ?? "button"}
      variant={tone === "proceed" ? "solid" : tone === "way-out" ? "outline" : "ghost"}
    />
  );
}

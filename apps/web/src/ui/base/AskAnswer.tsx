import type { ComponentProps, KeyboardEvent } from "react";
import { cn } from "../shadcn/utils";
import { OctantButton } from "./OctantButton";

// Its own module, apart from the card, because a waiting request's row in
// Needs you and Inbox answers with it, and that row loads with the window
// while the card and its stylesheet load only when something asks.

/** A focused permission can be granted with Space. Enter must not grant it. */
export function preventPermissionEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * One answer to an ask (maintainer decisions, 2026-12-03 and 2026-12-18): one
 * button family. The answer that proceeds is the ink; the way out and every
 * further choice between them (such as "Allow for this session") take the one
 * outline button, so the card shows two looks, not three, and a further
 * choice keeps its edge on the dark card where a grey fill vanished. Every
 * answer is a full 28px button, with way-out and proceed at least 72px wide.
 * The accent is never an answer's colour.
 */
export function AskAnswer(
  props: Omit<ComponentProps<typeof OctantButton>, "variant" | "size"> & {
    readonly tone: "way-out" | "proceed" | "quiet";
    /** Enter must not grant access. Space still activates the focused button. */
    readonly grantsAccess?: boolean;
  },
) {
  const { tone, className, grantsAccess, ...rest } = props;
  return (
    <OctantButton
      {...rest}
      className={cn("ask-card__answer", className)}
      data-ask-answer={tone}
      onKeyDown={
        grantsAccess
          ? (event) => {
              preventPermissionEnter(event);
              if (event.key !== "Enter") rest.onKeyDown?.(event);
            }
          : rest.onKeyDown
      }
      size="default"
      type={rest.type ?? "button"}
      variant={tone === "proceed" ? "solid" : "outline"}
    />
  );
}

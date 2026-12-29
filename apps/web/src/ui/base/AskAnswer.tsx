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

type ButtonPress = NonNullable<ComponentProps<typeof OctantButton>["onClick"]>;

/**
 * An answer to an ask takes no second press of a double click: what stands
 * under the pointer by then is another answer, the card's next step or another
 * request, which nobody has read. Neither the form it would send nor the row it
 * stands in takes that press.
 */
export function onFirstPress(answer: ButtonPress | undefined): ButtonPress {
  return (event) => {
    if (event.detail < 2) {
      answer?.(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
}

/**
 * One answer to an ask (maintainer decision, 2026-12-26). The answer that
 * proceeds is the card's one primary button; a further choice (such as "Allow
 * for this session") is a grey one, and the way out is quiet, so the card says
 * at a glance which answer moves the work on.
 */
export function AskAnswer(
  props: Omit<ComponentProps<typeof OctantButton>, "variant" | "size"> & {
    readonly tone: "way-out" | "proceed" | "quiet";
    /** Enter must not grant access. Space still activates the focused button. */
    readonly grantsAccess?: boolean;
    /** Only moves between a card's steps and answers nothing, so every press counts. */
    readonly movesStep?: boolean;
  },
) {
  const { tone, className, grantsAccess, movesStep, onClick, ...rest } = props;
  return (
    <OctantButton
      {...rest}
      className={cn("ask-card__answer", className)}
      data-ask-answer={tone}
      onClick={movesStep === true ? onClick : onFirstPress(onClick)}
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
      variant={tone === "proceed" ? "solid" : tone === "quiet" ? "secondary" : "ghost"}
    />
  );
}

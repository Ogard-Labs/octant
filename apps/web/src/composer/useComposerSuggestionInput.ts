import type { KeyboardEvent } from "react";
import { suggestionPlaceholder, useComposerSuggestion } from "../followUps/FollowUpSuggestionChips";
import type { ComposerInputElement } from "./ComposerInput";

export interface ComposerSuggestionInput {
  /** "Reply…", or the suggested next message while the composer is empty. */
  readonly placeholder: string;
  /** The empty composer is showing a suggestion. */
  readonly suggested: boolean;
  /** True when the key accepted or dismissed the offer. */
  readonly handleSuggestionKey: (event: KeyboardEvent<ComposerInputElement>) => boolean;
}

/**
 * Chat, Work and Code share the same empty-draft shortcuts. An open picker
 * gets first refusal. Once the person types, navigation belongs to the editor.
 */
export function useComposerSuggestionInput(
  draft: string,
  apply: (text: string) => void,
): ComposerSuggestionInput {
  const suggestion = useComposerSuggestion();
  const offered = draft.length === 0 ? suggestion : undefined;
  return {
    placeholder: offered === undefined ? "Reply…" : suggestionPlaceholder(offered.prompt),
    suggested: offered !== undefined,
    handleSuggestionKey: (event) => {
      if (
        offered === undefined ||
        event.defaultPrevented ||
        (event.key !== "Tab" && event.key !== "ArrowRight" && event.key !== "Escape") ||
        event.shiftKey ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.nativeEvent.isComposing
      ) {
        return false;
      }
      event.preventDefault();
      if (event.key === "Escape") {
        event.stopPropagation();
        offered.dismiss();
        return true;
      }
      apply(offered.prompt);
      offered.markUsed();
      return true;
    },
  };
}

import type { KeyboardEvent } from "react";
import { suggestionPlaceholder, useComposerSuggestion } from "../followUps/FollowUpSuggestionChips";
import type { ComposerInputElement } from "./ComposerInput";

/** What the empty prompt draws while it offers the next message. */
export interface ComposerSuggestionOffer {
  /** The suggested message's first line, as the person would send it. */
  readonly text: string;
  /** Where this one stands among several ("1/3"); absent for a single offer. */
  readonly position?: string;
  /** What the key hint says, for its tooltip and for assistive technology. */
  readonly description: string;
  /** Takes the offer, as Tab does. */
  readonly accept: () => void;
}

export interface ComposerSuggestionInput {
  /** "Reply…", or the suggested next message while the composer is empty. */
  readonly placeholder: string;
  /** The empty composer is showing a suggestion. */
  readonly suggested: boolean;
  /** The prompt's description while it offers a message: what the hint says. */
  readonly hint: string | undefined;
  readonly offer: ComposerSuggestionOffer | undefined;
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
  const choices = offered?.choices;
  const accept = () => {
    if (offered === undefined) return;
    apply(offered.prompt);
    offered.markUsed();
  };
  // The hint says it in so many words; a screen reader hears the same.
  const description =
    choices === undefined
      ? "Suggested message. Tab to accept."
      : `Suggested message ${choices.index + 1} of ${choices.count}. Tab to accept, Alt or Option with Up or Down for another.`;
  const text = offered === undefined ? "" : suggestionPlaceholder(offered.prompt);
  return {
    placeholder: offered === undefined ? "Reply…" : text,
    hint: offered === undefined ? undefined : description,
    offer:
      offered === undefined
        ? undefined
        : {
            text,
            ...(choices === undefined ? {} : { position: `${choices.index + 1}/${choices.count}` }),
            description,
            accept,
          },
    suggested: offered !== undefined,
    handleSuggestionKey: (event) => {
      if (
        offered === undefined ||
        event.defaultPrevented ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.nativeEvent.isComposing
      ) {
        return false;
      }
      if (event.altKey) {
        if (!choices || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return false;
        event.preventDefault();
        event.stopPropagation();
        choices.cycle(event.key === "ArrowUp" ? -1 : 1);
        return true;
      }
      if (event.key !== "Tab" && event.key !== "ArrowRight" && event.key !== "Escape") return false;
      event.preventDefault();
      if (event.key === "Escape") {
        event.stopPropagation();
        offered.dismiss();
        return true;
      }
      accept();
      return true;
    },
  };
}

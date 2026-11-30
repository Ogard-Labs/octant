import { useId } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";
import type { HomeGridCardDefinition } from "./homeCards";

/**
 * One card as a section of the start screen: its title and count on the
 * heading line above, then its body, or one quiet line, on the card the list's
 * sections use. A glass card with an icon and a heavier title inside it once
 * stood under those sections and read as a different kind of thing. The card's
 * data hook runs here, so a card that is off is never mounted and reads
 * nothing. A card that hides when empty leaves the grid instead of showing its
 * line.
 */
export function HomeCard(props: { readonly definition: HomeGridCardDefinition }) {
  const { definition } = props;
  const content = definition.useContent();
  const titleId = useId();
  if (content.status === "ready" && content.count === 0 && definition.hideWhenEmpty === true) {
    return null;
  }
  return (
    <section
      aria-labelledby={titleId}
      className="home-card"
      data-card={definition.id}
      data-state={
        content.status === "loading" ? "loading" : content.count === 0 ? "empty" : "ready"
      }
    >
      <header className="home-list__head">
        <h2 className="home-list__title home-card__title" id={titleId}>
          {definition.title}
        </h2>
        {content.status === "ready" && content.count > 0 ? (
          <span className="home-list__count home-card__count">{content.count}</span>
        ) : null}
      </header>
      <OctantCard className="home-list__card home-card__body">
        {content.status === "loading" ? (
          <p className="home-list__quiet">Looking…</p>
        ) : content.count === 0 ? (
          <>
            <p className="home-list__quiet">{content.emptyLabel ?? definition.emptyLabel}</p>
            {content.emptyAction === undefined ? null : (
              <OctantButton
                className="home-card__empty-action window-no-drag"
                onClick={content.emptyAction.onSelect}
                size="sm"
                type="button"
                variant="secondary"
              >
                {content.emptyAction.label}
              </OctantButton>
            )}
          </>
        ) : (
          content.body
        )}
      </OctantCard>
    </section>
  );
}

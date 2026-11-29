import { useId } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCard, OctantCardContent, OctantCardHeader } from "../ui/base/OctantCard";
import type { HomeGridCardDefinition } from "./homeCards";

/**
 * One card's chrome: icon, title, and count in the header, then its body or one
 * quiet line. The card's data hook runs here, so a card that is off is never
 * mounted and reads nothing. A card that hides when empty leaves the grid
 * instead of showing its line.
 */
export function HomeCard(props: { readonly definition: HomeGridCardDefinition }) {
  const { definition } = props;
  const content = definition.useContent();
  const titleId = useId();
  if (content.status === "ready" && content.count === 0 && definition.hideWhenEmpty === true) {
    return null;
  }
  const Icon = definition.icon;
  return (
    <OctantCard
      aria-labelledby={titleId}
      className="home-card outline-0"
      data-card={definition.id}
      // The cards stand on the start screen's ground beside the composer, so
      // they wear its material. With the plain card fill the ground's
      // characters ran through them at full strength.
      variant="glass"
      data-state={
        content.status === "loading" ? "loading" : content.count === 0 ? "empty" : "ready"
      }
    >
      <OctantCardHeader className="home-card__header">
        <Icon aria-hidden="true" className="home-card__icon" size={16} />
        <h2 className="oct-section-label home-card__title" id={titleId}>
          {definition.title}
        </h2>
        {content.status === "ready" && content.count > 0 ? (
          <span className="oct-meta home-card__count">{content.count}</span>
        ) : null}
      </OctantCardHeader>
      <OctantCardContent className="home-card__body">
        {content.status === "loading" ? (
          <p className="oct-row-detail home-card__quiet">Looking…</p>
        ) : content.count === 0 ? (
          <>
            <p className="oct-row-detail home-card__quiet">
              {content.emptyLabel ?? definition.emptyLabel}
            </p>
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
      </OctantCardContent>
    </OctantCard>
  );
}

import { ArrowRight, X } from "../ui/icons";
import type { WhatsNewCardContent } from "../settings/useWhatsNewAfterUpdate";
import { OctantButton } from "../ui/base/OctantButton";
import { ApertureMark } from "./ApertureArt";
import { SIDEBAR_ACCOUNT_TRIGGER_SELECTOR } from "./SidebarProfile";

export interface SidebarWhatsNewProps {
  readonly content: WhatsNewCardContent;
  readonly onDismiss: () => void;
  readonly onOpenNotes: () => void;
}

/**
 * A quiet card at the foot of the full sidebar, shown once after an update the
 * person chose. It is not drawn on the icon rail, so nothing is acknowledged
 * until the sidebar is open and the person answers it. Pressing it anywhere
 * but the X opens the notes.
 */
export function SidebarWhatsNew(props: SidebarWhatsNewProps) {
  // The pressed button leaves with the card, which would drop focus to the
  // page. Focus goes to the person's account control, the nearest one that
  // stays: the profile row under the card, or, with the icon rail beside the
  // sidebar, the rail's account face, which is outside the sidebar.
  const leave = (answer: () => void) => () => {
    document.querySelector<HTMLElement>(SIDEBAR_ACCOUNT_TRIGGER_SELECTOR)?.focus();
    answer();
  };
  const { changes, headline } = props.content;
  const counted =
    changes === 0 ? undefined : `${String(changes)} ${changes === 1 ? "change" : "changes"}`;
  return (
    <section aria-label="What's new" className="whats-new-card">
      <ApertureMark className="whats-new-card__art" />
      <p className="whats-new-card__kicker">New in Octant</p>
      <p className="whats-new-card__headline">{headline}</p>
      <OctantButton
        {...(counted === undefined ? {} : { "aria-label": `${counted}. See what's new` })}
        className="whats-new-card__open"
        onClick={leave(props.onOpenNotes)}
        type="button"
        variant="bare"
      >
        {counted ?? "See what's new"}
        <ArrowRight aria-hidden="true" size={16} />
      </OctantButton>
      <OctantButton
        aria-label="Dismiss"
        className="whats-new-card__dismiss"
        onClick={leave(props.onDismiss)}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <X aria-hidden="true" size={12} />
      </OctantButton>
    </section>
  );
}

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CONNECTOR_LOGOS } from "../extensions/connectorLogos";
import { ChevronDown } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingsOutlineRegistration, SettingsSection } from "./primitives";

/** The event a deep link sends to a closed fold that holds its row (see `revealSettingsAncestors`). */
const SETTINGS_REVEAL_EVENT = "settings-reveal";

export interface IntegrationServiceCardProps {
  /** The anchor other surfaces link to, such as `settings-github`. */
  readonly id: string;
  readonly name: string;
  readonly logo: "github" | "gitlab" | "linear";
  /** The connected account, or "Not connected". */
  readonly account: ReactNode;
  /** One sentence under the account: what is wrong, or what Octant uses it for. */
  readonly detail?: ReactNode;
  /** The one main action, such as Connect. Manage stays beside it, quiet. */
  readonly action?: ReactNode;
  /** Opens the card, for a state that needs a decision inside it. */
  readonly attention?: boolean;
  /** The service's other settings, shown under the card once Manage opens it. */
  readonly children: ReactNode;
}

/**
 * One service on the Integrations page: its mark, the account it is signed in
 * as, one main action, and the rest of its settings behind Manage. GitHub took
 * four sections, Linear three and GitLab two, so the page read as a long form
 * of one service after another; closed, each is now one card.
 *
 * The settings behind Manage stay mounted while closed, so Settings search and
 * deep links still find their rows and open the card on the way in, and the
 * page's "On this page" row names only the card, never a section inside it.
 */
export function IntegrationServiceCard(props: IntegrationServiceCardProps) {
  const detailsId = useId();
  const details = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? props.attention === true;

  useEffect(() => {
    const element = details.current;
    if (element === null) return;
    const reveal = () => setChosen(true);
    element.addEventListener(SETTINGS_REVEAL_EVENT, reveal);
    return () => element.removeEventListener(SETTINGS_REVEAL_EVENT, reveal);
  }, []);

  const logo = CONNECTOR_LOGOS[props.logo];
  return (
    <SettingsSection className="integration-card" id={props.id} title={props.name}>
      <div className="setgroup">
        <div className="integration-card__head">
          {logo === undefined ? null : (
            <svg
              aria-hidden="true"
              className="integration-card__mark"
              focusable="false"
              height={20}
              viewBox="0 0 24 24"
              width={20}
            >
              <path d={logo.path} fill="currentColor" />
            </svg>
          )}
          <div className="integration-card__text">
            <span className="integration-card__account">{props.account}</span>
            {props.detail === undefined ? null : (
              <span className="integration-card__detail">{props.detail}</span>
            )}
          </div>
          <div className="integration-card__actions">
            {props.action}
            <OctantButton
              aria-controls={detailsId}
              aria-expanded={open}
              aria-label={`Manage ${props.name}`}
              className="integration-card__manage"
              onClick={() => setChosen(!open)}
              size="sm"
              type="button"
              variant={props.action === undefined ? "secondary" : "ghost"}
            >
              Manage
              <ChevronDown aria-hidden="true" className="integration-card__chevron" size={16} />
            </OctantButton>
          </div>
        </div>
      </div>
      <div
        className="integration-card__details"
        data-settings-fold={open ? "open" : "closed"}
        hidden={!open}
        id={detailsId}
        ref={details}
      >
        <SettingsOutlineRegistration.Provider value={undefined}>
          {props.children}
        </SettingsOutlineRegistration.Provider>
      </div>
    </SettingsSection>
  );
}

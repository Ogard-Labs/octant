import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronDown } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { SETTINGS_REVEAL_EVENT, SettingsOutlineRegistration, SettingsSection } from "./primitives";
import "./integrations-settings.css";

export interface IntegrationServiceCardProps {
  /** The anchor other surfaces link to, such as `settings-github`. */
  readonly id: string;
  readonly name: string;
  /** The connected account, or "Not connected". */
  readonly account: ReactNode;
  /** One sentence under the account: what is wrong, or what Octant uses it for. */
  readonly detail?: ReactNode;
  /** The one main action, such as Connect. Manage stays beside it, quiet. */
  readonly action?: ReactNode;
  /** Opens the card, for a state that needs a decision inside it. */
  readonly attention?: boolean;
  /**
   * What Manage opens as rows of the card's own group, under the account:
   * Settings rows and folds on the page's own edges. A service that gives
   * rows passes no `children`.
   */
  readonly rows?: ReactNode;
  /** The service's destructive rows: a group of their own under the card's, last. */
  readonly danger?: ReactNode;
  /** What the last command answered, under the card's groups, open or closed. */
  readonly notice?: ReactNode;
  /** The service's other settings as sections under the card, once Manage opens it. */
  readonly children?: ReactNode;
}

/** Opens the card when a deep link or a search lands on something it holds. */
function useRevealOpens(
  element: RefObject<HTMLElement | null>,
  present: boolean,
  reveal: () => void,
) {
  useEffect(() => {
    const target = element.current;
    if (!present || target === null) return;
    target.addEventListener(SETTINGS_REVEAL_EVENT, reveal);
    return () => target.removeEventListener(SETTINGS_REVEAL_EVENT, reveal);
  }, [element, present, reveal]);
}

/**
 * One service on the Integrations page: the account it is signed in
 * as, one main action, and the rest of its settings behind Manage. GitHub took
 * four sections, Linear three and GitLab two, so the page read as a long form
 * of one service after another; closed, each is now one card.
 *
 * Given `rows`, Manage opens them in the card's own group under the account,
 * and the destructive rows in a group of their own under it: the page's rows
 * and folds on the page's edges. Four section heads on an indented edge of
 * their own read as a second page inside the first.
 *
 * What Manage opens stays mounted while closed, so Settings search and deep
 * links still find its rows and open the card on the way in, and the page's
 * "On this page" row names only the card, never a section inside it.
 */
export function IntegrationServiceCard(props: IntegrationServiceCardProps) {
  const detailsId = useId();
  const dangerId = useId();
  const details = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const danger = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? props.attention === true;
  const reveal = useCallback(() => setChosen(true), []);
  useRevealOpens(details, props.children !== undefined, reveal);
  useRevealOpens(rows, props.rows !== undefined, reveal);
  useRevealOpens(danger, props.danger !== undefined, reveal);
  const fold = open ? "open" : "closed";
  const controls = props.danger === undefined ? detailsId : `${detailsId} ${dangerId}`;

  return (
    <SettingsSection className="integration-card" id={props.id} title={props.name}>
      <div className="setgroup">
        <div className="integration-card__head">
          {/* The account starts on the row's edge, as every row label does:
              a service mark before it set it on an edge of its own. The
              section's heading already names the service. */}
          <div className="integration-card__text">
            <span className="integration-card__account">{props.account}</span>
            {props.detail === undefined ? null : (
              <span className="integration-card__detail">{props.detail}</span>
            )}
          </div>
          <div className="integration-card__actions">
            {props.action}
            <OctantButton
              aria-controls={controls}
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
        {props.rows === undefined ? null : (
          <div
            className="integration-card__rows"
            data-settings-fold={fold}
            hidden={!open}
            id={detailsId}
            ref={rows}
          >
            {props.rows}
          </div>
        )}
      </div>
      {props.danger === undefined ? null : (
        <div
          className="setgroup integration-card__danger"
          data-settings-fold={fold}
          hidden={!open}
          id={dangerId}
          ref={danger}
        >
          {props.danger}
        </div>
      )}
      {props.notice}
      {props.children === undefined ? null : (
        <div
          className="integration-card__details"
          data-settings-fold={fold}
          hidden={!open}
          id={detailsId}
          ref={details}
        >
          <SettingsOutlineRegistration.Provider value={undefined}>
            {props.children}
          </SettingsOutlineRegistration.Provider>
        </div>
      )}
    </SettingsSection>
  );
}

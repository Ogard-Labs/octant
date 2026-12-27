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
import { CONNECTOR_LOGOS } from "../extensions/connectorLogos";
import {
  SETTINGS_REVEAL_EVENT,
  SettingsOutlineRegistration,
  SettingsSection,
  SettingsStateWord,
} from "./primitives";
import "./integrations-settings.css";

export interface IntegrationServiceState {
  readonly tone: "ok" | "attention" | "failed" | "off";
  readonly label: string;
}

export interface IntegrationServiceCardProps {
  /** The anchor other surfaces link to, such as `settings-github`. */
  readonly id: string;
  readonly name: string;
  /** Which connector's mark stands before the name, such as `github`. */
  readonly mark: string;
  /** The connected account; its state stands in its place while there is none. */
  readonly account?: ReactNode;
  /** How the connection is doing, in the shared state word. */
  readonly state?: IntegrationServiceState | undefined;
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

function serviceMark(mark: string): ReactNode {
  const logo = CONNECTOR_LOGOS[mark];
  return logo === undefined ? undefined : (
    <svg focusable="false" height={16} viewBox="0 0 24 24" width={16}>
      <path d={logo.path} fill="currentColor" />
    </svg>
  );
}

/**
 * The card before the service has answered, or when it could not: the same
 * heading and row, holding one line. Without them the first service on the
 * page was a loose sentence over the next one's card, and the page jumped when
 * the answer came.
 */
export function IntegrationServiceStatus(props: {
  readonly id: string;
  readonly name: string;
  readonly mark: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const mark = serviceMark(props.mark);
  return (
    <SettingsSection
      className="integration-card"
      id={props.id}
      {...(mark === undefined ? {} : { mark })}
      title={props.name}
    >
      <div className="setgroup">
        <div className="integration-card__head">
          <div className="integration-card__text">{props.children}</div>
          {props.action === undefined ? null : (
            <div className="integration-card__actions">{props.action}</div>
          )}
        </div>
      </div>
    </SettingsSection>
  );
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
 * One service on the Integrations page: its mark and name, the account it is
 * signed in as with the state of the connection, one main action, and the rest
 * of its settings behind Manage. GitHub took four sections, Linear three and
 * GitLab two, so the page read as a long form of one service after another;
 * closed, each is now one row.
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
  const mark = serviceMark(props.mark);
  const stateWord =
    props.state === undefined ? null : (
      <SettingsStateWord tone={props.state.tone}>{props.state.label}</SettingsStateWord>
    );

  return (
    <SettingsSection
      className="integration-card"
      id={props.id}
      {...(mark === undefined ? {} : { mark })}
      title={props.name}
    >
      <div className="setgroup">
        <div className="integration-card__head">
          {/* The account starts on the row's edge, as every row label does:
              the mark is the heading's, which already names the service. With
              no account the connection's state is the row's own first line. */}
          <div className="integration-card__text">
            <span className="integration-card__account">{props.account ?? stateWord}</span>
            {props.detail === undefined ? null : (
              <span className="integration-card__detail">{props.detail}</span>
            )}
          </div>
          <div className="integration-card__actions">
            {props.account === undefined ? null : stateWord}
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

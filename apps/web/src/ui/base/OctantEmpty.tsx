import { Compass, RefreshCw, TriangleAlert, Unplug, type IconComponent } from "../icons";
import { useId, type ReactNode } from "react";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyDescription,
  EmptyEyebrow,
  EmptyMedia,
  EmptyTitle,
} from "../shadcn/empty";
import { OctantButton } from "./OctantButton";
import { OctantSpinner } from "./OctantSpinner";

export {
  Empty as OctantEmptyRoot,
  EmptyContent as OctantEmptyContent,
  EmptyHeader as OctantEmptyHeader,
  EmptyDescription as OctantEmptyDescription,
  EmptyEyebrow as OctantEmptyEyebrow,
  EmptyMedia as OctantEmptyMedia,
  EmptyTitle as OctantEmptyTitle,
};

export type OctantEmptyState = "disconnected" | "loading" | "neutral" | "warning";

/** A loading state draws the spinner instead. */
const stateIcons: Record<Exclude<OctantEmptyState, "loading">, IconComponent> = {
  disconnected: Unplug,
  neutral: Compass,
  warning: TriangleAlert,
};

/** The card layout with caller-drawn mark and action. */
export interface OctantEmptyCardProps {
  readonly layout?: "card";
  readonly state?: undefined;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly eyebrow?: string;
  readonly icon?: ReactNode;
  /** One sentence under the title, when the title leaves something to say. */
  readonly message?: ReactNode;
  readonly role?: "alert" | "status";
  readonly title: string;
}

/**
 * A named state: the glyph comes from `state` and the action is one button.
 * **card** sits inside a pane or panel; **page** is a state that is the whole
 * window (a refused launch, a lost connection): a large dotted mark, a centred
 * title, one line, and the way back as a text link. A loading state is always
 * the card, whatever the layout.
 */
export interface OctantEmptyStateProps {
  readonly layout?: "card" | "page";
  readonly state: OctantEmptyState;
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
    /** The action's own glyph; a retry is the default, not the only meaning. */
    readonly glyph?: IconComponent;
  };
  readonly eyebrow?: string;
  /** One sentence under the title; a loading line is the title alone. */
  readonly message?: string;
  readonly role?: "alert" | "status";
  readonly title: string;
}

/** The quiet line: a line of text, not a card. An optional icon and a real button frame it. */
export interface OctantEmptyLineProps {
  readonly layout: "line";
  readonly state?: undefined;
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
  /** A quiet mark above the line, for a page with nothing on it. Decorative. */
  readonly icon?: ReactNode;
  /** The line is all a pane shows, so its title is that pane's heading. */
  readonly heading?: boolean;
  /** "alert" for a line that says something just failed; a status otherwise. */
  readonly role?: "alert" | "status";
  /**
   * "page" is a surface with nothing on it, where the sentence is the only
   * thing to read. "lane" is one empty column beside full ones, where the same
   * sentence in the same ink shouts louder than the real cards next to it.
   */
  readonly tone?: "page" | "lane";
}

export type OctantEmptyProps = OctantEmptyCardProps | OctantEmptyStateProps | OctantEmptyLineProps;

/** Empty, connection, error, and whole-window states. */
export function OctantEmpty(props: OctantEmptyProps) {
  if (props.layout === "line") return <LineEmpty {...props} />;
  if (props.state !== undefined) {
    if (props.layout === "page" && props.state !== "loading") return <PageEmpty {...props} />;
    return <StateEmpty {...props} />;
  }
  return <CardEmpty {...props} />;
}

function CardEmpty({
  action,
  className,
  eyebrow,
  icon,
  message,
  role,
  title,
}: OctantEmptyCardProps) {
  const hasIcon = icon !== undefined;
  return (
    <Empty className={className} role={role}>
      {hasIcon ? <EmptyMedia>{icon}</EmptyMedia> : null}
      <EmptyHeader className={hasIcon ? undefined : "col-span-2"}>
        {eyebrow === undefined ? null : <EmptyEyebrow>{eyebrow}</EmptyEyebrow>}
        <EmptyTitle>{title}</EmptyTitle>
        {message === undefined ? null : <EmptyDescription>{message}</EmptyDescription>}
      </EmptyHeader>
      {action === undefined ? null : (
        <EmptyContent className={hasIcon ? undefined : "col-span-2 col-start-1"}>
          {action}
        </EmptyContent>
      )}
    </Empty>
  );
}

function StateEmpty(props: OctantEmptyStateProps) {
  const StateIcon = props.state === "loading" ? undefined : stateIcons[props.state];
  return (
    <Empty
      // The card's edge is an outline, and a state has no card. The stylesheet
      // cleared a border the card no longer draws, which left a hairline box
      // around "Code is disconnected".
      className="shell-state outline-0"
      data-state={props.state}
      role={props.role ?? (props.state === "loading" ? "status" : undefined)}
    >
      {/* Every state's mark is neutral ink in every style. A warning-coloured
          triangle on a screen whose glyph and title already say what is wrong
          reads as an alarm it is not. */}
      <EmptyMedia>
        {StateIcon === undefined ? <OctantSpinner /> : <StateIcon aria-hidden="true" size={16} />}
      </EmptyMedia>
      <EmptyHeader>
        {props.eyebrow === undefined ? null : <EmptyEyebrow>{props.eyebrow}</EmptyEyebrow>}
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.message === undefined ? null : <EmptyDescription>{props.message}</EmptyDescription>}
      </EmptyHeader>
      {props.action === undefined ? null : (
        <EmptyContent>
          {/* Outline, as every Retry beside a failure and every tool's
              empty-state action: a grey fill read as a second, louder kind. */}
          <OctantButton onClick={props.action.onClick} type="button" variant="secondary">
            {props.action.glyph === undefined ? (
              <RefreshCw aria-hidden="true" size={16} />
            ) : (
              <props.action.glyph aria-hidden="true" size={16} />
            )}
            <span>{props.action.label}</span>
          </OctantButton>
        </EmptyContent>
      )}
    </Empty>
  );
}

/**
 * A whole-window state. The mark is the state's glyph drawn as a field of dots,
 * the same grain as the pulsing character ground, in the primary ink; the
 * eyebrow is left out, since the title already says what happened.
 */
function PageEmpty(props: OctantEmptyStateProps) {
  return (
    <section
      aria-label={props.title}
      className="shell-state shell-state--page"
      data-state={props.state}
      role={props.role}
    >
      <DottedMark state={props.state} />
      <h1 className="shell-state__page-title">{props.title}</h1>
      {props.message === undefined ? null : (
        <p className="shell-state__page-message">{props.message}</p>
      )}
      {props.action === undefined ? null : (
        <OctantButton
          className="shell-state__page-action"
          onClick={props.action.onClick}
          type="button"
          variant="link"
        >
          <span className="shell-state__page-action-label">{props.action.label}</span>
        </OctantButton>
      )}
    </section>
  );
}

/**
 * The state's glyph as dots: a dot grid shown only where the glyph is. A
 * warning is a filled triangle with its mark cut out of it, a lost connection a
 * cloud with a cut across it, and the neutral page a compass: solid shapes the
 * dots can fill, which the interface icons' thin lines are not.
 */
function DottedMark(props: { readonly state: OctantEmptyState }) {
  // useId yields characters a url(#…) reference cannot carry.
  const id = `shell-state-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const pattern = `${id}-dots`;
  const mask = `${id}-shape`;
  return (
    <svg aria-hidden="true" className="shell-state__mark" viewBox="0 0 20 20">
      <defs>
        {/* About a dot every 6px at the mark's 96px, each under 2px: the
            open grain of the reference, not a halftone. */}
        <pattern height="1.25" id={pattern} patternUnits="userSpaceOnUse" width="1.25">
          <circle cx="0.625" cy="0.625" fill="currentColor" r="0.18" />
        </pattern>
        <mask id={mask}>
          {props.state === "warning" ? (
            <>
              <path d="M10 2.08 L18.75 17.5 L1.25 17.5 Z" fill="white" />
              <rect fill="black" height="5.83" rx="0.5" width="1.83" x="9.08" y="7.08" />
              <rect fill="black" height="1.83" rx="0.5" width="1.83" x="9.08" y="14.17" />
            </>
          ) : props.state === "disconnected" ? (
            <>
              <path
                d="M2.59 8.42C2.59 4.89 5.46 2.08 9.03 2.08c2.66 0 4.93 1.55 5.92 3.8C17.79 6.12 20 8.41 20 11.28c0 3.01-2.44 5.39-5.47 5.39H4.18C1.86 16.67 0 14.86 0 12.55c0-1.74 1.07-3.23 2.59-3.82Z"
                fill="white"
              />
              <path d="M3 0.5 L19 19" stroke="black" strokeWidth="1.6" />
            </>
          ) : (
            <path
              d="M10 1.25a8.75 8.75 0 1 0 0 17.5 8.75 8.75 0 0 0 0-17.5ZM14.2 5.8l-2.8 5.6-5.6 2.8 2.8-5.6Z"
              fill="white"
              fillRule="evenodd"
            />
          )}
        </mask>
      </defs>
      <rect fill={`url(#${pattern})`} height="20" mask={`url(#${mask})`} width="20" />
    </svg>
  );
}

function LineEmpty(props: OctantEmptyLineProps) {
  return (
    <div className="surface-empty" data-tone={props.tone ?? "page"} role={props.role ?? "status"}>
      {props.icon === undefined ? null : (
        <span aria-hidden="true" className="surface-empty__icon">
          {props.icon}
        </span>
      )}
      <span
        className={props.tone === "lane" ? "oct-meta" : "oct-row-label"}
        {...(props.heading === true ? { "aria-level": 2, role: "heading" } : {})}
      >
        {props.title}
      </span>
      {props.detail === undefined ? null : <span className="oct-row-detail">{props.detail}</span>}
      {props.action === undefined ? null : (
        <span className="surface-empty__action">{props.action}</span>
      )}
    </div>
  );
}

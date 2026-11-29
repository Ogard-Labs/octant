import { ShieldQuestionMark, type IconComponent } from "../icons";
import type { ReactNode } from "react";
import { cn } from "../shadcn/utils";

export interface OctantApprovalCardProps {
  readonly label: string;
  readonly summary: ReactNode;
  readonly detail?: ReactNode;
  /**
   * What the card asks about, as the glyph in its header tile: a terminal for
   * a command, a pencil for a file edit, a globe for the network. Absent, the
   * card asks for a permission in general.
   */
  readonly icon?: IconComponent;
  /**
   * What a person should read before answering, placed ahead of the answer
   * controls in both layout and reading order.
   */
  readonly context?: ReactNode;
  /**
   * Absent on a card this window may read but not answer. Given in the order
   * a dialog reads: the way out first, the answer that proceeds last, at the
   * trailing edge.
   */
  readonly actions?: ReactNode;
  readonly error?: string | undefined;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function OctantApprovalCard(props: OctantApprovalCardProps) {
  return (
    <section
      aria-label={props.label}
      className={cn(
        "approval-row approval-row--request approval-card composer-card",
        props.className,
      )}
      role="group"
    >
      <ComposerCardHeader
        icon={props.icon ?? ShieldQuestionMark}
        title={props.summary}
        {...(props.detail === undefined ? {} : { detail: props.detail })}
      />
      {props.context}
      {props.actions === undefined ? null : (
        <div className="approval-row__actions">{props.actions}</div>
      )}
      {props.children}
      {props.error === undefined ? null : (
        <p className="approval-row__error" role="alert">
          {props.error}
        </p>
      )}
    </section>
  );
}

/**
 * The head every card above the composer shares: a small tile whose glyph
 * names the subject, the title in the primary ink, and one line under it in
 * the secondary ink. The tile is decoration; the title carries the meaning.
 */
export function ComposerCardHeader(props: {
  readonly icon: IconComponent;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** The title's element, for a card whose title is its form's own heading. */
  readonly titleClassName?: string;
}) {
  const Icon = props.icon;
  return (
    <div className="composer-card__header">
      <span aria-hidden="true" className="composer-card__tile">
        <Icon size={16} />
      </span>
      <span className={cn("approval-row__text composer-card__title", props.titleClassName)}>
        {props.title}
        {props.detail === undefined ? null : (
          <span className="approval-row__detail composer-card__detail">{props.detail}</span>
        )}
      </span>
    </div>
  );
}

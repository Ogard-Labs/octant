import { useId, type ReactNode } from "react";
import type { IconComponent } from "../ui/icons";

/**
 * A device pane's state on the stage (setup checks, a device to pick, a
 * desktop that cannot start) as the panel's tool state: the tool's mark, its
 * title with any status mark beside it, its body, and its answers, centred on
 * the panel's own ground. A raised white card with a shadow here was a third
 * card style beside the flat tools and their centred states.
 */
export function DeviceCard(props: {
  readonly title: string;
  /** The tool's own mark above the title, as every tool state has one. */
  readonly icon?: IconComponent;
  /** Beside the title: a spinner while busy, an info mark. */
  readonly marks?: ReactNode;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
  /**
   * "start" puts the mark, title and answers on the body's start edge: a
   * checklist reads down its left edge, and a centred title over it stood
   * apart from the list it heads.
   */
  readonly align?: "start";
}) {
  const headingId = useId();
  const Icon = props.icon;
  return (
    <section aria-labelledby={headingId} className="device-card" data-align={props.align}>
      {Icon === undefined ? null : (
        <span aria-hidden="true" className="device-card__mark">
          <Icon size={16} />
        </span>
      )}
      <header className="device-card__head">
        <h2 className="device-card__title" id={headingId}>
          {props.title}
        </h2>
        {props.marks}
      </header>
      {props.children === undefined ? null : (
        <div className="device-card__body">{props.children}</div>
      )}
      {props.actions === undefined ? null : (
        <footer className="device-card__actions">{props.actions}</footer>
      )}
    </section>
  );
}

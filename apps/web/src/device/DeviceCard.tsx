import { useId, type ReactNode } from "react";
import {
  OctantCard,
  OctantCardContent,
  OctantCardFooter,
  OctantCardHeader,
  OctantCardTitle,
} from "../ui/base/OctantCard";

/**
 * A device pane's state on the stage (setup checks, a device to pick, a
 * desktop that cannot start) as the shared in-page card: its title with any
 * status mark beside it, its body, and its answers at the trailing edge. The
 * three had a pane bar for a title, a shadow and a filled black button, a card
 * style of their own.
 */
export function DeviceCard(props: {
  readonly title: string;
  /** Beside the title: a spinner while busy, an info mark. */
  readonly marks?: ReactNode;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const headingId = useId();
  return (
    <OctantCard aria-labelledby={headingId} className="device-card">
      <OctantCardHeader className="device-card__head">
        <OctantCardTitle id={headingId}>{props.title}</OctantCardTitle>
        {props.marks}
      </OctantCardHeader>
      {props.children === undefined ? null : (
        <OctantCardContent className="device-card__body">{props.children}</OctantCardContent>
      )}
      {props.actions === undefined ? null : (
        <OctantCardFooter className="device-card__actions">{props.actions}</OctantCardFooter>
      )}
    </OctantCard>
  );
}

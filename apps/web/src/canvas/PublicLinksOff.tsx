import { OctantButton } from "../ui/base/OctantButton";
import { READING_LINK_CLASS } from "../ui/InlineReference";

const WHERE = "Settings › Computers & devices › Public links";

/**
 * Public links are off, and where to turn them on: a way there from a window
 * that can open Settings, and the place by name from one that cannot.
 */
export function PublicLinksOff(props: {
  /** This device may turn them on. */
  readonly mayTurnOn: boolean;
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  if (!props.mayTurnOn)
    return (
      <>Public links are off. They are turned on in {WHERE}, on the computer running Octant.</>
    );
  return (
    <>
      Public links are off. Turn them on in{" "}
      {props.onOpenSettings === undefined ? (
        WHERE
      ) : (
        <OctantButton
          className={`artifact-panel__link ${READING_LINK_CLASS}`}
          onClick={props.onOpenSettings}
          type="button"
          variant="bare"
        >
          {WHERE}
        </OctantButton>
      )}
      .
    </>
  );
}

import { createContext, useContext } from "react";
import { PictureInPicture2 } from "../ui/icons";
import { EnvironmentItem, EnvironmentRow } from "../environment/EnvironmentGroup";
import { OctantButton } from "../ui/base/OctantButton";

export interface ThreadActivityPreviewState {
  readonly available: boolean;
  readonly hidden: boolean;
  readonly setHidden: (hidden: boolean) => void;
}

export const ThreadActivityPreviewContext = createContext<ThreadActivityPreviewState | null>(null);

/** Presentation only: the preview keeps ownership of its sessions and approvals. */
export function ThreadActivityEnvironment() {
  const preview = useContext(ThreadActivityPreviewContext);
  if (preview === null || !preview.available) return null;
  const action = preview.hidden ? "Show" : "Hide";
  return (
    <section aria-label="Computer use">
      <EnvironmentItem>
        <EnvironmentRow icon={PictureInPicture2} label="Computer use" />
        <div className="environment-item__actions">
          <OctantButton
            aria-expanded={!preview.hidden}
            aria-label={`${action} Picture in Picture`}
            onClick={() => preview.setHidden(!preview.hidden)}
            size="xs"
            type="button"
            variant="secondary"
          >
            {action} preview
          </OctantButton>
        </div>
      </EnvironmentItem>
    </section>
  );
}

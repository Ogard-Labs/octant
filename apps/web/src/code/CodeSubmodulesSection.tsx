import type {
  CheckoutSubmoduleEntry,
  CheckoutSubmodulesView,
} from "@octant/contracts/project-repositories";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

export interface CodeSubmodulesSectionProps {
  readonly view: CheckoutSubmodulesView;
  readonly onRetryInit?: () => void;
  readonly retrying?: boolean;
}

function submoduleStateLabel(entry: CheckoutSubmoduleEntry): string {
  switch (entry.state) {
    case "uninitialized":
      return "Not initialized";
    case "modified":
      return "Pointer changed";
    case "conflict":
      return "Conflict";
    case "clean":
      return "Initialized";
  }
}

/**
 * Lists a checkout's submodules with their initialization state and commit
 * pointer diff, plus a **Try again** button when initialization failed or a
 * submodule is not initialized yet. Commit and push inside submodules stay
 * deferred; this view is read-only apart from retrying `submodule update --init`.
 */
export function CodeSubmodulesSection(props: CodeSubmodulesSectionProps) {
  const { view, onRetryInit, retrying = false } = props;
  if (view.submodules.length === 0 && view.initFailure === undefined) return null;
  const hasUninitialized = view.submodules.some((entry) => entry.state === "uninitialized");

  return (
    <section aria-label="Submodules" className="code-git-pane__submodules">
      <div className="code-git-pane__submodules-header">
        <h2>Submodules</h2>
        {onRetryInit !== undefined && (view.initFailure !== undefined || hasUninitialized) ? (
          <OctantButton
            disabled={retrying}
            onClick={onRetryInit}
            size="sm"
            type="button"
            variant="secondary"
          >
            {retrying ? "Initializing…" : "Try again"}
          </OctantButton>
        ) : null}
      </div>
      {view.initFailure !== undefined ? (
        <OctantAlert tone="warning">{view.initFailure}</OctantAlert>
      ) : null}
      {view.submodules.length > 0 ? (
        <ul className="code-git-pane__status">
          {view.submodules.map((entry) => {
            const pointerChanged =
              entry.expectedOid !== undefined &&
              entry.headOid !== undefined &&
              entry.expectedOid !== entry.headOid;
            return (
              <li className="code-git-pane__status-row" key={entry.path}>
                <span className="code-git-pane__status-label">{submoduleStateLabel(entry)}</span>
                <span>{entry.path}</span>
                {pointerChanged ? (
                  <code>
                    {entry.expectedOid?.slice(0, 7)} → {entry.headOid?.slice(0, 7)}
                  </code>
                ) : entry.headOid !== undefined ? (
                  <code>{entry.headOid.slice(0, 7)}</code>
                ) : entry.expectedOid !== undefined ? (
                  <code>{entry.expectedOid.slice(0, 7)}</code>
                ) : null}
                {entry.dirty === true ? (
                  <span className="code-git-pane__status-label">Uncommitted changes</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

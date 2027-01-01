import type { CodeRelativePath } from "@octant/contracts/checkout-threads";
import { OctantAlert } from "../ui/base/OctantAlert";
import { ToolPart } from "../surface/ToolParts";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { RotateCw, X } from "../ui/icons";
import type {
  CodeBreakpointUnresolvedReason,
  CheckoutDebugThreadState,
} from "./codeDebugWindowState";

const REASON: Readonly<Record<CodeBreakpointUnresolvedReason, string>> = {
  "not-checked": "Unresolved: this file has not been checked on the current Project and checkout.",
  changed: "Unresolved: the file's identity or contents changed. Line numbers have not moved.",
  missing: "Unresolved: this file is missing. Its saved line numbers have not moved.",
  unavailable: "Unresolved: this file could not be read. Recheck after restoring access.",
  unsaved:
    "Unresolved: this editor has unsaved changes. Save or discard them before using these locations.",
  unconfirmed:
    "Unresolved: a line was chosen in an unsaved or changed file. Review the current clean locations.",
  "line-missing":
    "Unresolved: a saved line is outside the current file. Remove that line or repair the file.",
  "project-changed":
    "Unresolved: this thread's Project changed. Review the current clean locations.",
};
/** Configuration only: no saved entry starts or attaches a session. */
export function BreakpointConfigurationList(props: {
  readonly state: CheckoutDebugThreadState;
  readonly pending: ReadonlySet<CodeRelativePath>;
  readonly onOpen?: (path: CodeRelativePath, line: number) => void;
  readonly onRemove: (path: CodeRelativePath, line: number) => void;
  readonly onRecheck: () => void;
  readonly onReaccept: (path: CodeRelativePath) => Promise<boolean>;
}) {
  if (props.state.breakpoints.size === 0 && props.state.persistenceWarning === undefined)
    return null;
  const count = [...props.state.breakpoints.values()].reduce(
    (total, lines) => total + lines.length,
    0,
  );
  return (
    <ToolPart
      actions={
        <OctantIconButton label="Recheck breakpoint files" onClick={props.onRecheck} type="button">
          <RotateCw aria-hidden="true" size={16} />
        </OctantIconButton>
      }
      count={count}
      label="Breakpoints"
    >
      {props.state.persistenceWarning === undefined ? null : (
        <OctantAlert tone="warning">{props.state.persistenceWarning}</OctantAlert>
      )}
      <ul className="tool-rows">
        {[...props.state.breakpoints].map(([path, lines]) => {
          const file = props.state.breakpointFiles?.get(path);
          const verified = props.state.breakpointFiles === undefined || file?.status === "verified";
          const pending = props.pending.has(path);
          const canReaccept =
            file?.observed?.clean === true &&
            lines.every((line) => line <= (file.observed?.lineCount ?? 0));
          return (
            <li key={path}>
              {/* A verified file needs no words of its own to look at: its
                  marks are filled. The state is still said to a reader. */}
              <p
                className={
                  verified && !pending ? "visually-hidden" : "tool-part__empty run-debug__held-note"
                }
                role="status"
              >
                {pending
                  ? "Checking saved locations…"
                  : verified
                    ? "Verified"
                    : `${REASON[file?.reason ?? "not-checked"]} Not sent to the debugger.`}
              </p>
              <ul className="tool-rows">
                {lines.map((line) => (
                  <li className="tool-row run-debug__breakpoint-row" key={line}>
                    <span
                      aria-hidden="true"
                      className="run-debug__breakpoint-mark"
                      data-verified={verified ? "true" : undefined}
                    />
                    {props.onOpen === undefined ? (
                      <span className="tool-row__name" title={path}>
                        {path}:{line}
                      </span>
                    ) : (
                      <OctantButton
                        className="tool-row__name run-debug__breakpoint-open"
                        onClick={() => props.onOpen?.(path, line)}
                        title={path}
                        type="button"
                        variant="bare"
                      >
                        {path}:{line}
                      </OctantButton>
                    )}
                    <OctantIconButton
                      label={`Remove breakpoint ${path}:${String(line)}`}
                      onClick={() => props.onRemove(path, line)}
                      type="button"
                    >
                      <X aria-hidden="true" size={16} />
                    </OctantIconButton>
                  </li>
                ))}
              </ul>
              {verified ? null : (
                <OctantButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending || !canReaccept}
                  onClick={() => void props.onReaccept(path)}
                >
                  Use current locations in {path}
                </OctantButton>
              )}
            </li>
          );
        })}
      </ul>
      <p className="tool-part__empty run-debug__held-note">
        {props.state.breakpointFiles === undefined
          ? "Held in this window."
          : "Saved on this device for this window and checkout."}
      </p>
    </ToolPart>
  );
}

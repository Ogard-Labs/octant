import { useContext, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { CodeNewThreadWorkspace } from "@octant/contracts/projects";
import { NewTaskDraftScopeContext, NewTaskDraftsContext } from "../composer/useNewTaskPrompt";
import { EnvironmentCard, EnvironmentRow } from "../environment/EnvironmentGroup";
import { homeRelativePath } from "../lib/homeRelativePath";
import { Folder, GitBranch, Laptop } from "../ui/icons";
import { EnvironmentToolButton } from "./DockToolButtons";
import type { DockToolButton } from "./dockToolButtonsModel";
import { FloatingEnvironment } from "./FloatingEnvironment";
import "./draftEnvironment.css";

export interface DraftEnvironmentProps {
  /** Only the focused pane's draft shows Environment, as only it has its header's place. */
  readonly focused: boolean;
  /** The computer the thread will start on. */
  readonly computer: { readonly name: string; readonly thisComputer: boolean };
  /** The Project the thread will start in and its folder; absent for No project. */
  readonly project?: { readonly name: string; readonly folder?: string | undefined } | undefined;
  /**
   * Code: what the thread starts from before the person chooses in the
   * composer's Where. The choice made there wins once it is made.
   */
  readonly codeStart?:
    | { readonly workspace: CodeNewThreadWorkspace; readonly branch?: string | undefined }
    | undefined;
}

const NO_DRAFTS_SUBSCRIPTION = () => () => {};

/**
 * A draft's Environment: the same button a thread's header ends with, and the
 * same card over the stage's corner, holding where the thread will start: the
 * computer, the Project's folder and, in Code, the branch and whether it
 * starts on a new worktree. A start screen has no other tool (maintainer
 * decision, 2026-12-05). Everything here is read from the draft itself, so
 * nothing reaches the host, no provider starts and no worktree is made before
 * the first message is sent.
 */
export function DraftEnvironment(props: DraftEnvironmentProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  // The tool tray the button stood in is gone with the tabbed side panel;
  // until the draft's header offers a place, it stands at the draft's corner.
  const slot: HTMLElement | null = null;
  const drafts = useContext(NewTaskDraftsContext);
  const scope = useContext(NewTaskDraftScopeContext);
  // The window's draft keeps the card open with it. Held by this component,
  // it closed whenever a Project chosen from the question moved the window
  // and its panes mounted again.
  const keptOpen = useSyncExternalStore(
    drafts?.subscribe ?? NO_DRAFTS_SUBSCRIPTION,
    () => (scope === undefined ? undefined : drafts?.readEnvironmentOpen(scope)),
    () => undefined,
  );
  const open = keptOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (scope !== undefined && drafts !== undefined) drafts.writeEnvironmentOpen(scope, next);
    else setOwnOpen(next);
  };
  const checkout = useSyncExternalStore(
    drafts?.subscribe ?? NO_DRAFTS_SUBSCRIPTION,
    () => (scope === undefined ? undefined : drafts?.readCodeCheckout(scope)),
    () => undefined,
  );
  if (!props.focused) return null;
  const button: DockToolButton = {
    id: "environment",
    label: "Environment",
    pressed: open,
    open,
    press: { kind: "open-section" },
    tabIds: [],
    menu: [],
  };
  const control = (
    <span
      className="draft-environment__button window-no-drag"
      data-inline={slot === null ? "true" : undefined}
    >
      <EnvironmentToolButton button={button} onPress={() => setOpen(!open)} />
    </span>
  );
  const start =
    props.codeStart === undefined
      ? undefined
      : {
          worktree:
            (checkout?.workspaceOverride ?? props.codeStart.workspace) === "managed-worktree",
          branch:
            checkout?.baseBranch !== undefined && checkout.baseBranch !== ""
              ? checkout.baseBranch
              : props.codeStart.branch,
        };
  const folder = props.project?.folder;
  return (
    <>
      {/* The button ends the draft pane's header, where a thread's
          Environment stands; a draft drawn with no pane around it keeps it at
          its own top corner. */}
      {slot === null ? control : createPortal(control, slot)}
      {open ? (
        <FloatingEnvironment onClose={() => setOpen(false)}>
          <section
            aria-label="Environment details"
            className="thread-environment-dock draft-environment"
          >
            <EnvironmentCard>
              <EnvironmentRow
                icon={Laptop}
                label={props.computer.name}
                {...(props.computer.thisComputer && props.computer.name !== "This computer"
                  ? { detail: "This computer" }
                  : {})}
              />
              <EnvironmentRow
                icon={Folder}
                label={props.project?.name ?? "No project"}
                {...(folder === undefined || folder === ""
                  ? {}
                  : { path: homeRelativePath(folder), title: folder })}
              />
              {start === undefined ? null : (
                <EnvironmentRow
                  detail={start.worktree ? "New worktree" : "Project folder"}
                  icon={GitBranch}
                  label={start.branch ?? "Current branch"}
                />
              )}
            </EnvironmentCard>
            <p className="draft-environment__note">Nothing starts until you send.</p>
          </section>
        </FloatingEnvironment>
      ) : null}
    </>
  );
}

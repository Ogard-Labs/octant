import { useContext, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { NewThreadWorkspace } from "@octant/contracts/projects";
import { NewTaskDraftScopeContext, NewTaskDraftsContext } from "../composer/useNewTaskPrompt";
import { EnvironmentComputerRow } from "../environment/EnvironmentComputerRow";
import { EnvironmentPart, EnvironmentRow } from "../environment/EnvironmentGroup";
import { homeRelativePath } from "../lib/homeRelativePath";
import { Folder, GitBranch } from "../ui/icons";
import { EnvironmentToolButton } from "./DockToolButtons";
import type { DockToolButton } from "./dockToolButtonsModel";
import { DraftHeaderToolsContext } from "./draftHeaderTools";
import { FloatingEnvironment } from "./FloatingEnvironment";
import "../styles/environment.css";
import "./draftEnvironment.css";

export interface DraftEnvironmentProps {
  /** Only the focused pane's draft shows Environment, as only it has its header's place. */
  readonly focused: boolean;
  /** The computer the thread will start on. */
  readonly computer: { readonly name: string; readonly thisComputer: boolean };
  /** The Project the thread will start in and its folder; absent for No Project. */
  readonly project?: { readonly name: string; readonly folder?: string | undefined } | undefined;
  /**
   * Code: what the thread starts from before the person chooses in the
   * composer's Where. The choice made there wins once it is made.
   */
  readonly codeStart?:
    | { readonly workspace: NewThreadWorkspace; readonly branch?: string | undefined }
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
  const slot = useContext(DraftHeaderToolsContext);
  // Where no header offers a place, the button is placed against the pane:
  // on a start screen's ground the stage around the draft is a positioned box
  // starting under the sheet's top row, so placed against the stage it stood
  // a row lower than on a start screen with no ground (seen at 1280 and 760).
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const pane = anchor?.closest(".workspace-pane") ?? null;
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
          Environment stands; with no header it stands at the pane's top
          corner, and a draft drawn with no pane around it keeps it at its own. */}
      {slot !== null ? (
        createPortal(control, slot)
      ) : (
        <>
          <span hidden ref={setAnchor} />
          {pane === null ? control : createPortal(control, pane)}
        </>
      )}
      {open ? (
        <FloatingEnvironment note="Nothing starts until you send." onClose={() => setOpen(false)}>
          <section aria-label="Environment details" className="thread-environment-dock">
            <div className="environment-list">
              <EnvironmentPart group="place" label="Computer">
                <EnvironmentComputerRow
                  hostName={props.computer.name}
                  isThisComputer={props.computer.thisComputer}
                />
              </EnvironmentPart>
              <EnvironmentPart
                group="folder"
                label={start === undefined ? "Folder" : "Folder and Git"}
              >
                <EnvironmentRow
                  icon={Folder}
                  label={props.project?.name ?? "No Project"}
                  {...(folder === undefined || folder === ""
                    ? {}
                    : { path: homeRelativePath(folder), title: folder })}
                />
                {start === undefined ? null : (
                  <div className="environment-branch">
                    <EnvironmentRow
                      detail={start.worktree ? "New worktree" : "Project folder"}
                      icon={GitBranch}
                      label={start.branch ?? "Current branch"}
                      {...(start.branch === undefined ? {} : { title: start.branch })}
                    />
                  </div>
                )}
              </EnvironmentPart>
            </div>
          </section>
        </FloatingEnvironment>
      ) : null}
    </>
  );
}

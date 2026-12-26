import { decodePaneId } from "@octant/contracts/shell";
import { useContext, type ReactNode } from "react";
import { PaneDockToolsContext } from "../shell/PaneDockTools";
import { HostTower } from "../ui/icons";
import { ComposerMark } from "./ComposerMark";

/** How many frames a press waits for Environment to be drawn. */
const REVEAL_FRAMES = 30;

/**
 * Brings the group of Environment the person asked for into view and gives it
 * the keyboard. The card is drawn after the press, so it is looked for over a
 * few frames; a card that never comes leaves the focus where it was.
 */
function revealGroup(groupId: string, frames = REVEAL_FRAMES): void {
  requestAnimationFrame(() => {
    const group = document.querySelector<HTMLElement>(`[data-environment-group="${groupId}"]`);
    const control = group?.querySelector<HTMLElement>("button:not(:disabled), a[href]");
    if (control == null) {
      if (frames > 0) revealGroup(groupId, frames - 1);
      return;
    }
    group?.scrollIntoView?.({ block: "nearest" });
    control.focus({ preventScroll: true });
  });
}

/**
 * Where a thread runs, at the start of its strip: a branch, a worktree, a
 * folder. A press shows the group of the Environment panel that holds it, and
 * nothing here switches or changes it. A surface with no Environment of its
 * own (a side chat) says it as plain text.
 */
export function ComposerPlace(props: {
  readonly icon: ReactNode;
  readonly name: string;
  /** What the name is: "Branch", "Worktree", "Folder". */
  readonly kind: string;
  /** The full path or place, where the name is a short form of it. */
  readonly title?: string | undefined;
  /** The group of Environment that holds it. */
  readonly group: string;
}) {
  const tools = useContext(PaneDockToolsContext);
  const environment = tools?.model.environment;
  const said = `${props.kind} ${props.name}`;
  const title = props.title ?? said;
  if (tools === undefined || environment === undefined || environment.press.kind === "refused") {
    return (
      <span aria-label={said} className="composer-place" data-place="true" role="img" title={title}>
        {props.icon}
        <span className="composer-mark__name">{props.name}</span>
      </span>
    );
  }
  return (
    <ComposerMark
      icon={props.icon}
      label={`${said}, show in Environment`}
      name={props.name}
      onPress={(opener) => {
        const pane = opener.closest<HTMLElement>("[data-workspace-pane-id]");
        const paneId = pane?.dataset["workspacePaneId"];
        const target = paneId === undefined ? tools.activePaneId : decodePaneId(paneId);
        if (target === undefined) return;
        // As a press from a pane at rest: it shows the panel and never closes it.
        tools.onPress(target, "environment", opener, true);
        revealGroup(props.group);
      }}
      place
      title={title}
    />
  );
}

/**
 * Where a thread of a server Project runs, as `alias:folder`. This host reads
 * no branch or folder of it, so there is nothing for Environment to show and
 * the place is plain text.
 */
export function ComposerServerPlace(props: { readonly location: string }) {
  const said = `On a server: ${props.location}`;
  return (
    <span aria-label={said} className="composer-place" data-place="true" role="img" title={said}>
      <HostTower aria-hidden="true" size={16} />
      <span className="composer-mark__name">{props.location}</span>
    </span>
  );
}

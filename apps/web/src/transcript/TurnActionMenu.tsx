import {
  Copy,
  Ellipsis,
  Flag,
  GitFork,
  GitMerge,
  GraduationCap,
  History,
  MessageSquarePlus,
  NotebookPen,
  ReviewDiff,
  RotateCcw,
  Smartphone,
  Trash2,
  Undo2,
  type IconComponent,
} from "../ui/icons";
import { PhoneContinuationContext, type PhoneLocation } from "../continuity/PhoneContinuation";
import { useContext, type ReactNode } from "react";
import type { SavedNoteKind } from "@octant/contracts/saved-notes";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { useSaveWords } from "./useSaveWords";

export type TurnAction = OctantMenuItem;

/** A message's own words, which its menu offers to keep: a sent one as a prompt, a reply as a note. */
export interface TurnWords {
  readonly kind: SavedNoteKind;
  readonly text: string;
  /** The steps a reply was written around, so its answer can be told from a line on the way. */
  readonly steps?: ReadonlyArray<{ readonly replyBytes?: number | undefined }> | undefined;
}

/** Each action's glyph, by its value, so the three modes' menus cannot differ in one. */
const ACTION_ICONS: Readonly<Record<string, IconComponent<16>>> = {
  "checkpoint-forget": Trash2,
  "checkpoint-mark": Flag,
  "checkpoint-restore": RotateCcw,
  "continue-on-phone": Smartphone,
  "copy-markdown": Copy,
  "copy-references": Copy,
  fork: GitFork,
  "fork-message": GitFork,
  "fork-reply": GitFork,
  "merge-back": GitMerge,
  "restore-files": History,
  "review-since": ReviewDiff,
  rewind: Undo2,
  "rewind-message": Undo2,
  "rewind-reply": Undo2,
  "save-note": NotebookPen,
  "save-prompt": MessageSquarePlus,
  "teach-repo": GraduationCap,
};

/** Offered on a reply in a local Work or Code thread. */
export const TEACH_REPO_ACTION: TurnAction = {
  label: "Teach the repo",
  value: "teach-repo",
  description: "Writes a rule for you to review.",
};

function withIcon(action: TurnAction): TurnAction {
  const Icon = ACTION_ICONS[action.value];
  return action.icon !== undefined || Icon === undefined
    ? action
    : { ...action, icon: <Icon aria-hidden={true} size={16} /> };
}

export interface TurnActionMenuProps {
  readonly location?: PhoneLocation | undefined;
  readonly actions: ReadonlyArray<TurnAction>;
  readonly children: ReactNode;
  readonly onAction: (value: string) => void;
  /** Left out while a reply is still being written, and for what the person did not write. */
  readonly words?: TurnWords | undefined;
  /** The control's name; a turn with two menus names the second one. */
  readonly label?: string;
}

/**
 * One turn's secondary actions: a More actions control that appears on hover
 * or focus, and the same items on the platform context menu. Right-click is
 * never the only route, and the control stays in the tree so revealing it
 * cannot shift the transcript.
 */
export function TurnActionMenu(props: TurnActionMenuProps) {
  const offer = useContext(PhoneContinuationContext);
  const saving = useSaveWords(props.words);
  const offered =
    props.location && offer
      ? [...props.actions, { label: "Continue on phone…", value: "continue-on-phone" }]
      : props.actions;
  if (offered.length === 0) return props.children;
  // Beside the copying, which stands last; under a line where nothing copies.
  const actions = (
    saving === undefined
      ? offered
      : [
          ...props.actions,
          props.actions.length === 0 || props.actions.some(({ value }) => value.startsWith("copy-"))
            ? saving.action
            : { ...saving.action, startsGroup: true },
          ...offered.slice(props.actions.length),
        ]
  ).map(withIcon);
  const onAction = (value: string) => {
    if (saving !== undefined && value === saving.action.value) saving.save();
    else if (value === "continue-on-phone" && props.location) offer?.(props.location);
    else props.onAction(value);
  };
  return (
    <OctantContextMenu items={actions} onValueChange={onAction} triggerClassName="turn-action-menu">
      {props.children}
      <div className="turn-action-menu__more">
        <OctantMenu
          items={actions}
          onValueChange={onAction}
          trigger={<Ellipsis aria-hidden="true" className="icon" size={16} />}
          selectionMode="action"
          triggerClassName="shell-icon-button"
          triggerLabel={props.label ?? "More actions"}
          value=""
        />
      </div>
    </OctantContextMenu>
  );
}

/**
 * Writes to the clipboard when the host exposes one. A host without clipboard
 * access is not an error the reader can act on, so it stays silent — the same
 * shape the conversation export already uses.
 */
export async function copyText(value: string): Promise<boolean> {
  const writeText = globalThis.navigator?.clipboard?.writeText;
  if (typeof writeText !== "function") return false;
  try {
    await writeText.call(globalThis.navigator.clipboard, value);
    return true;
  } catch {
    // The host refused the clipboard; nothing was copied and nothing is claimed.
    return false;
  }
}

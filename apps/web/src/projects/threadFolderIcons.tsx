import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderIconName,
} from "@octant/contracts/thread-folders";
import {
  BookOpen,
  Bug,
  Code,
  Compass,
  FileText,
  Flag,
  Folder,
  GitBranch,
  Inbox,
  Layers,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Terminal,
  Wrench,
  type IconComponent,
} from "../ui/icons";

export const THREAD_FOLDER_ICON_COMPONENTS: Readonly<Record<ThreadFolderIconName, IconComponent>> =
  {
    folder: Folder,
    inbox: Inbox,
    sparkles: Sparkles,
    bug: Bug,
    rocket: Rocket,
    wrench: Wrench,
    bookmark: BookOpen,
    flag: Flag,
    layers: Layers,
    shield: Shield,
    compass: Compass,
    code: Code,
    terminal: Terminal,
    "file-text": FileText,
    "git-branch": GitBranch,
    star: Star,
  };

export const THREAD_FOLDER_COLOUR_LABELS: Readonly<Record<ThreadFolderColour, string>> = {
  neutral: "Neutral",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

/** Whether the person gave the group a look of its own, past the plain folder it starts with. */
export function threadFolderHasOwnLook(group: {
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
}): boolean {
  return (
    group.colour !== DEFAULT_THREAD_FOLDER_COLOUR ||
    group.icon.kind !== "icon" ||
    group.icon.name !== "folder"
  );
}

export function ThreadFolderMark(props: {
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
}) {
  if (props.icon.kind === "emoji") {
    return (
      <span
        aria-hidden="true"
        className="thread-folder-mark"
        data-folder-colour={props.colour}
        data-mark-kind="emoji"
      >
        {props.icon.emoji}
      </span>
    );
  }
  if (props.icon.kind === "monogram") {
    return (
      <span
        aria-hidden="true"
        className="thread-folder-mark"
        data-folder-colour={props.colour}
        data-mark-kind="monogram"
      >
        {props.icon.text.toUpperCase()}
      </span>
    );
  }
  const Icon = THREAD_FOLDER_ICON_COMPONENTS[props.icon.name];
  return (
    <span
      aria-hidden="true"
      className="thread-folder-mark"
      data-folder-colour={props.colour}
      data-mark-kind="icon"
    >
      <Icon aria-hidden="true" size={16} />
    </span>
  );
}

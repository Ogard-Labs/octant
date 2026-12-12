import { useId, useState, type FormEvent } from "react";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  MAX_THREAD_FOLDER_NAME_LENGTH,
  THREAD_FOLDER_COLOURS,
  THREAD_FOLDER_ICON_NAMES,
  type ThreadFolder,
  type ThreadFolderColour,
  type ThreadFolderIcon,
} from "@octant/contracts/thread-folders";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  THREAD_FOLDER_COLOUR_LABELS,
  THREAD_FOLDER_ICON_COMPONENTS,
  ThreadFolderMark,
} from "./threadFolderIcons";
import "../styles/thread-folders.css";

const QUICK_EMOJIS = ["📁", "🚀", "🐛", "✨", "🔧", "📌", "🧭", "🧪"] as const;

export interface ThreadFolderCustomizeDialogProps {
  readonly open: boolean;
  readonly folder?: ThreadFolder;
  readonly onClose: () => void;
  readonly onSave: (value: {
    readonly name: string;
    readonly icon: ThreadFolderIcon;
    readonly colour: ThreadFolderColour;
  }) => void;
}

export function ThreadFolderCustomizeDialog(props: ThreadFolderCustomizeDialogProps) {
  const titleId = useId();
  const nameInputId = useId();
  const emojiInputId = useId();
  const monogramInputId = useId();

  const initialIcon = props.folder?.icon ?? DEFAULT_THREAD_FOLDER_ICON;
  const [name, setName] = useState(props.folder?.name ?? "");
  const [colour, setColour] = useState<ThreadFolderColour>(
    props.folder?.colour ?? DEFAULT_THREAD_FOLDER_COLOUR,
  );
  const [markKind, setMarkKind] = useState<ThreadFolderIcon["kind"]>(initialIcon.kind);
  const [iconName, setIconName] = useState(
    initialIcon.kind === "icon" ? initialIcon.name : "folder",
  );
  const [emoji, setEmoji] = useState(initialIcon.kind === "emoji" ? initialIcon.emoji : "📁");
  const [monogram, setMonogram] = useState(
    initialIcon.kind === "monogram" ? initialIcon.text : "UI",
  );

  const resolvedIcon: ThreadFolderIcon =
    markKind === "emoji"
      ? { kind: "emoji", emoji: emoji.trim() || "📁" }
      : markKind === "monogram"
        ? {
            kind: "monogram",
            text: (monogram.trim() || name.trim().slice(0, 2) || "F").slice(0, 3),
          }
        : { kind: "icon", name: iconName };

  const trimmedName = name.trim();
  const heading = props.folder === undefined ? "New folder" : "Customize folder";

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trimmedName.length === 0) return;
    props.onSave({ name: trimmedName, icon: resolvedIcon, colour });
  };

  return (
    <OctantDialog
      className="thread-folder-dialog"
      label={heading}
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <div className="thread-folder-dialog__header">
        <h2 className="thread-folder-dialog__title" id={titleId}>
          {heading}
        </h2>
        <p className="thread-folder-dialog__description">
          Choose a name, semantic colour, and icon, emoji, or monogram.
        </p>
      </div>
      <form className="thread-folder-dialog__form" noValidate onSubmit={handleSubmit}>
        <div className="thread-folder-dialog__field">
          <label className="thread-folder-dialog__label" htmlFor={nameInputId}>
            Name
          </label>
          <div className="thread-folder-proposal__group-head">
            <ThreadFolderMark colour={colour} icon={resolvedIcon} />
            <OctantInput
              autoFocus
              id={nameInputId}
              maxLength={MAX_THREAD_FOLDER_NAME_LENGTH}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Release prep"
              value={name}
            />
          </div>
        </div>

        <div className="thread-folder-dialog__field">
          <span className="thread-folder-dialog__label">Colour</span>
          <div aria-label="Folder colour" className="thread-folder-dialog__swatches" role="group">
            {THREAD_FOLDER_COLOURS.map((candidate) => (
              <OctantButton
                aria-label={THREAD_FOLDER_COLOUR_LABELS[candidate]}
                aria-pressed={colour === candidate}
                className="thread-folder-swatch"
                data-folder-colour={candidate}
                key={candidate}
                onClick={() => setColour(candidate)}
                title={THREAD_FOLDER_COLOUR_LABELS[candidate]}
                type="button"
                variant="bare"
              />
            ))}
          </div>
        </div>

        <div className="thread-folder-dialog__field">
          <span className="thread-folder-dialog__label">Mark</span>
          <OctantToggleGroup<ThreadFolderIcon["kind"]>
            aria-label="Folder mark type"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected !== undefined) setMarkKind(selected);
            }}
            value={[markKind]}
          >
            <OctantToggleGroupItem value="icon">Icon</OctantToggleGroupItem>
            <OctantToggleGroupItem value="emoji">Emoji</OctantToggleGroupItem>
            <OctantToggleGroupItem value="monogram">Monogram</OctantToggleGroupItem>
          </OctantToggleGroup>

          {markKind === "icon" ? (
            <div aria-label="Folder icon" className="thread-folder-dialog__icon-grid" role="group">
              {THREAD_FOLDER_ICON_NAMES.map((candidate) => {
                const Icon = THREAD_FOLDER_ICON_COMPONENTS[candidate];
                return (
                  <OctantButton
                    aria-label={candidate}
                    aria-pressed={iconName === candidate}
                    className="thread-folder-icon-choice"
                    key={candidate}
                    onClick={() => setIconName(candidate)}
                    type="button"
                    variant="bare"
                  >
                    <Icon aria-hidden="true" size={16} />
                  </OctantButton>
                );
              })}
            </div>
          ) : markKind === "emoji" ? (
            <>
              <div
                aria-label="Quick emojis"
                className="thread-folder-dialog__icon-grid"
                role="group"
              >
                {QUICK_EMOJIS.map((candidate) => (
                  <OctantButton
                    aria-label={`Emoji ${candidate}`}
                    aria-pressed={emoji === candidate}
                    className="thread-folder-icon-choice"
                    key={candidate}
                    onClick={() => setEmoji(candidate)}
                    type="button"
                    variant="bare"
                  >
                    {candidate}
                  </OctantButton>
                ))}
              </div>
              <OctantInput
                aria-label="Custom emoji"
                id={emojiInputId}
                maxLength={16}
                onChange={(event) => setEmoji(event.target.value)}
                placeholder="Paste an emoji"
                value={emoji}
              />
            </>
          ) : (
            <OctantInput
              aria-label="Monogram letters"
              id={monogramInputId}
              maxLength={3}
              onChange={(event) => setMonogram(event.target.value)}
              placeholder="1–3 characters (e.g. API)"
              value={monogram}
            />
          )}
        </div>

        <div className="thread-folder-dialog__footer">
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton disabled={trimmedName.length === 0} type="submit" variant="solid">
            {props.folder === undefined ? "Create folder" : "Save"}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}

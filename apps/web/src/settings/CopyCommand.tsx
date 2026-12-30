import { useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";

export interface CopyCommandProps {
  /** What Copy puts on the clipboard. */
  readonly command: string;
  /** What is drawn in its place while names are masked. */
  readonly shown?: string;
  /** The button's spoken name, where the command itself may not be read out. */
  readonly label?: string;
}

/** A command to run in a terminal, with the button that copies it. */
export function CopyCommand({ command, shown = command, label }: CopyCommandProps) {
  return (
    <span className="settings-command">
      <code className="oct-meta--mono">{shown}</code>
      <CopyButton label={label ?? `Copy ${command}`} text={command} />
    </span>
  );
}

/** The button that copies a text, and says it did. */
export function CopyButton({ label, text }: { readonly label: string; readonly text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <OctantButton
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
      size="sm"
      type="button"
      variant="ghost"
    >
      {copied ? "Copied" : "Copy"}
    </OctantButton>
  );
}

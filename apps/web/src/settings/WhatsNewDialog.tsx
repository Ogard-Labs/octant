import { useId, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import type { BundledWhatsNew } from "../shell/hostBridge";
import "./whats-new.css";

export interface WhatsNewDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly document: BundledWhatsNew | undefined;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * Local notes for the running build. Never a network fetch — a missing
 * document is an empty state.
 */
export function WhatsNewDialog(props: WhatsNewDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const notes =
    props.document?.kind === "notes" ? whatsNewSections(props.document.text) : undefined;
  return (
    <OctantDialog
      className="whats-new__dialog"
      label="What's new"
      labelledBy={titleId}
      {...(props.document?.kind === "notes" ? { describedBy: descriptionId } : {})}
      onClose={props.onClose}
      open={props.open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <OctantDialogHeader
        // The release's own name hangs under the title with its version, so
        // the notes read as one list under one heading.
        {...(props.document?.kind === "notes"
          ? {
              description: (
                <>
                  <span>Octant {props.document.version}</span>
                  {notes?.headline === undefined ? null : ` · ${notes.headline}`}
                </>
              ),
              descriptionId,
            }
          : {})}
        title="What's new"
        titleId={titleId}
      />
      {props.document === undefined ? (
        <p className="whats-new__empty" role="status">
          Loading…
        </p>
      ) : props.document.kind === "empty" || notes === undefined ? (
        <p className="whats-new__empty" role="status">
          There are no notes for this build.
        </p>
      ) : (
        <>
          <div className="whats-new__body">
            {notes.blocks.map((block, index) =>
              block.kind === "list" ? (
                <ul key={index}>
                  {block.items.map((item, itemIndex) => (
                    <li key={itemIndex}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p key={index}>{block.text}</p>
              ),
            )}
          </div>
          <p className="whats-new__note">
            These notes come with Octant, so reading them contacts no network.
          </p>
        </>
      )}
      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Close
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}

export type WhatsNewBlock =
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly items: ReadonlyArray<string> };

const LIST_MARK = /^[-*•] /;

/**
 * The notes' first line is the release's name; the rest is paragraphs and
 * lists. A line that starts with a list mark is an item, so a release can
 * list what changed rather than describe it in prose.
 */
export function whatsNewSections(text: string): {
  readonly headline?: string;
  readonly blocks: ReadonlyArray<WhatsNewBlock>;
} {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim().length > 0);
  if (first < 0) return { blocks: [] };
  const headline = (lines[first] ?? "").trim();
  const blocks: WhatsNewBlock[] = [];
  for (const paragraph of whatsNewParagraphs(lines.slice(first + 1).join("\n"))) {
    const items: string[] = [];
    // Only a paragraph's first line can lack the mark: the lines under it
    // were joined to it already.
    for (const line of paragraph.split("\n")) {
      if (LIST_MARK.test(line)) items.push(line.replace(LIST_MARK, ""));
      else blocks.push({ kind: "paragraph", text: line });
    }
    if (items.length > 0) blocks.push({ kind: "list", items });
  }
  return { headline, blocks };
}

/**
 * The bundled notes are plain text wrapped at a fixed column, so rendering
 * them preformatted broke sentences mid-line ("Updates are signed,\nand").
 * Blank lines separate paragraphs; a line starting with a list marker keeps
 * its own line.
 */
export function whatsNewParagraphs(text: string): ReadonlyArray<string> {
  return text
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .reduce((joined, line) => {
          if (joined.length === 0) return line;
          return LIST_MARK.test(line) ? `${joined}\n${line}` : `${joined} ${line}`;
        }, ""),
    )
    .filter((paragraph) => paragraph.length > 0);
}

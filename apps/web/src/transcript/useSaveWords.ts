import { SAVED_NOTE_TEXT_MAX_CHARACTERS } from "@octant/contracts/saved-notes";
import { resolveFolderlessMessageParts } from "@octant/domain/folderless-message-parts";
import { replySections } from "@octant/domain/reply-sections";
import { useContext } from "react";
import { couldNot, WindowNoticeContext } from "../shell/windowNotice";
import { NOTE_TOO_LONG, useNoteSaving } from "../todos/useNoteSaving";
import { useTranscriptDisplayMask } from "./displayMask";
import type { TurnAction, TurnWords } from "./TurnActionMenu";

/** A reply's own prose: its thinking, its tool records and its suggestions are not its answer. */
function proseOf(body: string): string {
  return resolveFolderlessMessageParts({ role: "assistant", body })
    .flatMap((part) => (part.kind === "markdown" ? [part.text] : []))
    .join("\n\n");
}

/** The most a reply says between two steps: its answer, where the first line is often one on the way. */
function fullestPart({ steps, text }: TurnWords): string {
  if (steps === undefined || steps.length === 0) return text;
  return replySections(text, steps).reduce(
    (most, section) => (section.text.length > most.length ? section.text : most),
    "",
  );
}

/** Save as prompt or Save as note for one message, where this window has a list to save to. */
export function useSaveWords(
  words: TurnWords | undefined,
): { readonly action: TurnAction; readonly save: () => void } | undefined {
  const saving = useNoteSaving();
  const mask = useTranscriptDisplayMask();
  const say = useContext(WindowNoticeContext);
  if (saving === undefined || words === undefined || words.text.trim() === "") return undefined;
  const { kind } = words;
  // As the transcript shows it: what is masked there is never saved as it was.
  const shown = (said = words.text) => {
    const text = kind === "note" ? proseOf(said) : said;
    return mask === undefined ? text : mask(text);
  };
  // Showing only takes away, so a short message is not read for this.
  const tooLong =
    (mask !== undefined || words.text.length > SAVED_NOTE_TEXT_MAX_CHARACTERS) &&
    shown().length > SAVED_NOTE_TEXT_MAX_CHARACTERS;
  const held = tooLong ? NOTE_TOO_LONG : saving.waits;
  const save = async () => {
    const text = shown();
    let why = "Reload this window and try again.";
    try {
      // Loaded with the first message saved: most windows never save one.
      const { saveNote } = await import("../todos/saveNote");
      const outcome = await saveNote(saving.change, {
        kind,
        text,
        named: shown(fullestPart(words)),
      });
      if (outcome.status === "saved") {
        say?.({ title: `Saved to your ${kind}s`, detail: outcome.title, tone: "success" });
        return;
      }
      why = outcome.why;
    } catch {
      // A window left open across an update may no longer have the file.
    }
    say?.(couldNot(`save the ${kind}`, why));
  };
  return {
    action: {
      label: `Save as ${kind}`,
      value: `save-${kind}`,
      ...(held === undefined ? {} : { description: held, disabled: true }),
    },
    save: () => void save(),
  };
}

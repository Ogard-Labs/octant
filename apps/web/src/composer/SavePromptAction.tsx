import { SAVED_NOTE_TEXT_MAX_CHARACTERS } from "@octant/contracts/saved-notes";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveNote, type SaveNoteOutcome } from "../todos/saveNote";
import { NOTE_TOO_LONG, useNoteSaving } from "../todos/useNoteSaving";
import { OctantAlert } from "../ui/base/OctantAlert";
import { MessageSquarePlus } from "../ui/icons";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerNoticeSink } from "./ComposerNotice";
import type { ComposerStashContext, ComposerStashDraft } from "./composerStashDraft";
import { DRAFT_NEEDS_WORDS } from "./PromptLinkActions";
import { SAVED_NOTICE_MS } from "./useComposerStash";

/** Where a new thread starts, which is a choice about the thread and no part of its message. */
const ABOUT_THE_THREAD: ReadonlySet<ComposerStashContext["kind"]> = new Set([
  "create-from",
  "todo",
  "continuation",
]);

function holdsMoreThanWords(draft: ComposerStashDraft): boolean {
  return draft.files.length > 0 || draft.context.some(({ kind }) => !ABOUT_THE_THREAD.has(kind));
}

/**
 * Save as prompt, in every composer's + menu: the words written now go to the
 * window's saved prompts, and the message stays as it is. Returns the answer
 * where no composer takes it as a notice.
 */
export function useSavePromptAction(draft: ComposerStashDraft): ReactNode {
  const saving = useNoteSaving();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{
    readonly outcome: SaveNoteOutcome;
    readonly wordsOnly: boolean;
  }>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const saved = answer?.outcome.status === "saved";
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setAnswer(undefined), SAVED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [answer, saved]);

  const { text } = draft;
  const empty = text.trim() === "";
  const held = empty
    ? DRAFT_NEEDS_WORDS
    : text.length > SAVED_NOTE_TEXT_MAX_CHARACTERS
      ? NOTE_TOO_LONG
      : saving?.waits;
  const save = async () => {
    if (saving === undefined) return;
    setBusy(true);
    setAnswer(undefined);
    const outcome = await saveNote(saving.change, { kind: "prompt", text });
    if (!mounted.current) return;
    setBusy(false);
    setAnswer({ outcome, wordsOnly: holdsMoreThanWords(draft) });
  };
  useRegisterComposerMenuAction(
    "composer-save-prompt",
    saving === undefined
      ? undefined
      : {
          about: "draft",
          label: "Save as prompt",
          icon: <MessageSquarePlus size={16} />,
          ...(held === undefined ? {} : { description: held }),
          disabled: held !== undefined || busy,
          onSelect: () => void save(),
        },
  );

  const said =
    answer === undefined
      ? undefined
      : answer.outcome.status === "not-saved"
        ? answer.outcome.why
        : answer.wordsOnly
          ? "Saved to your prompts. Only the words are kept, not files or what mentions point to."
          : "Saved to your prompts.";
  const taken = useComposerNoticeSink(
    "composer-save-prompt",
    said === undefined
      ? undefined
      : {
          key: "composer-save-prompt",
          text: said,
          ...(saved
            ? { tone: "neutral", transient: true }
            : {
                tone: "warning",
                title: "Couldn't save the prompt",
                onDismiss: () => setAnswer(undefined),
              }),
        },
  );
  return taken || said === undefined ? null : (
    <OctantAlert layout="row" tone={saved ? "success" : "warning"}>
      {said}
    </OctantAlert>
  );
}

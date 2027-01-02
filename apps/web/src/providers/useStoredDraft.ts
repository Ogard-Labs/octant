import { useState } from "react";

/** The text a person types over a value the computer keeps. */
export interface StoredDraft<Draft, Value> {
  readonly draft: Draft;
  readonly type: (draft: Draft) => void;
  /** Sends what the boxes were read as, unless the computer holds it or is being sent it. */
  readonly send: (value: Value) => void;
  /** The boxes still say what the computer did not take. */
  readonly refused: boolean;
  /** The boxes say what the computer holds. */
  readonly saved: boolean;
}

interface Boxes<Draft> {
  readonly draft: Draft;
  /** The stored text these boxes were last held against. */
  readonly stored: string | undefined;
  /** What the computer holds, or is being sent. */
  readonly held: string;
  /** What the boxes said when they last came from the computer or went to it. */
  readonly settled: string | undefined;
  /** The save whose answer is awaited. */
  readonly sending: symbol | undefined;
  readonly refused: string | undefined;
}

/**
 * Boxes that are saved when the person leaves them or presses Enter. What they
 * type is theirs until the computer holds it: a stored value replaces the text
 * only while nobody has typed since the last one came or went, so digits typed
 * while a save is on its way stay, and what the computer refused stays to be
 * sent again.
 */
export function useStoredDraft<Draft, Value>(props: {
  readonly stored: Value;
  readonly draftOf: (value: Value) => Draft;
  readonly onSave: (value: Value) => Promise<boolean>;
}): StoredDraft<Draft, Value> {
  const { draftOf, onSave } = props;
  const storedDraft = draftOf(props.stored);
  const stored = JSON.stringify(storedDraft);
  const [boxes, setBoxes] = useState<Boxes<Draft>>({
    draft: storedDraft,
    stored,
    held: stored,
    settled: stored,
    sending: undefined,
    refused: undefined,
  });
  const text = JSON.stringify(boxes.draft);
  // Followed while rendering: an effect would land on a keystroke made before it ran.
  if (boxes.sending === undefined && boxes.stored !== stored) {
    setBoxes({
      ...boxes,
      stored,
      held: stored,
      ...(text === boxes.settled ? { draft: storedDraft, settled: stored } : {}),
    });
  }

  return {
    draft: boxes.draft,
    type: (draft) => setBoxes((current) => ({ ...current, draft })),
    send: (value) => {
      const draft = draftOf(value);
      const sent = JSON.stringify(draft);
      if (sent === boxes.held) {
        setBoxes((current) => ({ ...current, draft, settled: sent }));
        return;
      }
      const sending = Symbol();
      setBoxes((current) => ({
        ...current,
        draft,
        held: sent,
        settled: sent,
        sending,
        refused: undefined,
      }));
      void onSave(value)
        .catch(() => false)
        .then((taken) =>
          setBoxes((current) => {
            // Only the newest save says what the computer holds.
            if (current.sending !== sending) return current;
            return taken
              ? { ...current, sending: undefined }
              : // Held against the stored value again, and no longer the computer's to replace.
                {
                  ...current,
                  sending: undefined,
                  stored: undefined,
                  settled: undefined,
                  refused: sent,
                };
          }),
        );
    },
    refused: boxes.refused === text,
    saved: boxes.sending === undefined && text === stored,
  };
}

import { decodeSavedNoteListView } from "@octant/contracts/saved-notes";
import type { SavedNotesSource } from "../todos/savedNotes";

const PROMPTS: ReadonlyArray<readonly [title: string, text: string]> = [
  [
    "Review this branch as a careful reader",
    "Review this branch as a careful reader. Name each fault with the file and the line, the most serious first, and say what would happen to a person who meets it.",
  ],
  ["Weekly summary", "Summarize what changed this week in five lines, for someone who was away."],
  [
    "Write the release notes from the merged pull requests, in everyday words, and leave out",
    "Write the release notes from the merged pull requests, in everyday words, and leave out what nobody will notice.",
  ],
  ["Tidy the imports", "Tidy the imports"],
  [
    "Explain a failure",
    "Read the last failed check.\nSay why it failed before you change anything.",
  ],
  ["Plan first", "Write a plan of at most ten steps and wait for my yes."],
  ["Older prompt", "Not among the six a bare slash shows."],
];

/** A list with seven prompts and a note, already read, on which every change succeeds. */
export const SAVED_NOTES: SavedNotesSource = {
  read: {
    status: "ready",
    view: decodeSavedNoteListView({
      kind: "saved-note-list",
      hostId: "00000000-0000-4000-8000-000000000901",
      notes: [
        ...PROMPTS.map(([title, text], index) => ({ kind: "prompt", title, text, index })),
        { kind: "note", title: "A note", text: "Never in the slash list.", index: 7 },
      ].map(({ index, ...note }) => ({
        ...note,
        id: `00000000-0000-4000-8000-00000000091${String(index)}`,
        projects: [],
        tags: [],
        version: 1,
        createdAt: "2026-08-18T08:12:00.000Z",
        updatedAt: "2026-08-18T08:12:00.000Z",
      })),
    }),
  },
  change: async () => ({ status: "saved" }),
  hold: () => () => undefined,
};

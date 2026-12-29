import type { CanvasBlock } from "@octant/contracts/canvas";

type Kind = CanvasBlock["kind"];

/** The everyday word for a kind of block, one and several, where its own name is not one. */
const KIND_WORDS: Partial<Record<Kind, readonly [one: string, several: string]>> = {
  metric: ["key figure", "key figures"],
  progress: ["progress bar", "progress bars"],
  status: ["status line", "status lines"],
  sequence: ["sequence diagram", "sequence diagrams"],
  state: ["state diagram", "state diagrams"],
  er: ["data diagram", "data diagrams"],
  swimlane: ["swimlane diagram", "swimlane diagrams"],
  mindmap: ["mind map", "mind maps"],
  math: ["formula", "formulas"],
  diff: ["code change", "code changes"],
  flow: ["flow board", "flow boards"],
  choice: ["question", "questions"],
  spreadsheet: ["sheet", "sheets"],
  mockup: ["screen sketch", "screen sketches"],
  "comparison-matrix": ["comparison table", "comparison tables"],
  "rich-text": ["text", "texts"],
  "key-value": ["list of facts", "lists of facts"],
  "code-excerpt": ["code sample", "code samples"],
  "artifact-reference": ["linked artifact", "linked artifacts"],
  "file-reference": ["linked file", "linked files"],
  "preview-reference": ["linked preview", "linked previews"],
  "browser-reference": ["linked page", "linked pages"],
  "evidence-reference": ["linked record", "linked records"],
  "source-reference": ["linked source", "linked sources"],
};

const COUNTS = ["two", "three", "four", "five", "six", "seven", "eight", "nine"];
const lists = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

function kindPhrase(kind: Kind, count: number): string {
  // A deck reads as its slides, however few decks there are.
  if (kind === "deck") return "the slides";
  const plain = kind.replaceAll("-", " ");
  const [one, several] = KIND_WORDS[kind] ?? [plain, `${plain}s`];
  return count === 1 ? `the ${one}` : `the ${COUNTS[count - 2] ?? String(count)} ${several}`;
}

/**
 * The kinds as one plain phrase, "the two key figures and the slides", and
 * whether the verb after it is the plural one. Kinds and counts only: a label
 * can itself be private.
 */
export function blockKindsPhrase(kinds: ReadonlyArray<Kind>): {
  readonly text: string;
  readonly several: boolean;
} {
  const counts = new Map<Kind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return {
    text: lists.format([...counts].map(([kind, count]) => kindPhrase(kind, count))),
    several: kinds.length > 1 || kinds[0] === "deck",
  };
}

/**
 * Pure shaping for one thread hand-off.
 *
 * The server cuts the thread the way export does; this module decides whether
 * that cut can be handed off, what the thread's provider is asked, and how
 * the Markdown it answers with becomes Canvas blocks. Nothing here reads
 * state, runs a provider, or decides who may ask — the export policy already
 * settled who may read the thread.
 */

import type { CanvasBlock } from "@octant/contracts/canvas";
import type {
  ThreadExportBundle,
  ThreadExportTranscriptEntry,
} from "@octant/contracts/thread-export";
import type { ThreadHandOffRefusalReason } from "@octant/contracts/thread-hand-off";
import type { MovedConversation } from "@octant/contracts/thread-move-requests";
import { MARKDOWN_TARGET } from "./markdownWords";

/** Transcript text the prompt carries at most; older entries are named, not sent. */
const MAX_TRANSCRIPT_CHARS = 48_000;
const MAX_ENTRY_CHARS = 8_000;
const MAX_TITLE_CHARS = 120;
/** Blocks one hand-off document may hold; the tail is folded into the last block. */
const MAX_DOCUMENT_BLOCKS = 96;
const MAX_BLOCK_CHARS = 32_000;

export const HAND_OFF_SECTIONS = [
  "Objective",
  "Workspace and context",
  "What was done",
  "What is left",
  "Decisions and risks",
  "How to continue",
] as const;

/**
 * What the cut itself rules out. A running turn would hand off a moving
 * target; a thread outside a Project has nowhere to keep the document; an
 * empty thread has nothing to hand off.
 */
export function decideThreadHandOff(
  bundle: ThreadExportBundle,
):
  | { readonly kind: "allow" }
  | { readonly kind: "refuse"; readonly reason: ThreadHandOffRefusalReason } {
  if (bundle.omissions.some((omission) => omission.kind === "in-progress")) {
    return { kind: "refuse", reason: "turn-running" };
  }
  if (bundle.octant.projectId === undefined) return { kind: "refuse", reason: "project-required" };
  if (bundle.transcript.entries.length === 0) return { kind: "refuse", reason: "empty-thread" };
  return { kind: "allow" };
}

export function threadHandOffTitle(bundle: ThreadExportBundle): string {
  return `Hand-off: ${bundle.octant.title}`.slice(0, MAX_TITLE_CHARS).trim();
}

/**
 * The instruction the thread's provider receives: the export cut, most recent
 * turns first when the transcript had to be shortened, and the six sections a
 * person continuing the work needs. The answer is asked for as plain Markdown
 * so it maps onto Canvas headings and paragraphs without a second parser.
 */
export function buildThreadHandOffPrompt(bundle: ThreadExportBundle): string {
  const lines: string[] = [
    "You are writing a hand-off document for a colleague who will continue this thread without you.",
    "Use only what the transcript below says; do not invent detail, and say plainly when something is unknown.",
    "Answer in plain Markdown with exactly these `##` section headings, in this order:",
    ...HAND_OFF_SECTIONS.map((section) => `## ${section}`),
    "Write short paragraphs and `-` bullet lists. No tables, no code fences, no preamble, no closing remarks.",
    "",
    `Thread: ${bundle.octant.title} (${bundle.octant.mode} mode)`,
    `Cut taken at ${bundle.octant.generatedAt}; provider ${String(bundle.provenance.providerInstanceId)}, model ${String(bundle.provenance.modelId)}.`,
  ];
  if (bundle.evidence.artifacts.length > 0) {
    lines.push(
      `Artifacts on this thread: ${bundle.evidence.artifacts.map((artifact) => artifact.title).join("; ")}.`,
    );
  }
  if (bundle.evidence.completion !== undefined) {
    lines.push(
      `Delivery: ${bundle.evidence.completion.deliveryTarget} — ${bundle.evidence.completion.satisfactionEvidence}`,
    );
  }
  const omissions = bundle.omissions.filter((omission) => omission.kind !== "in-progress");
  if (omissions.length > 0) {
    lines.push(
      `The cut left out: ${omissions.map((omission) => `${omission.kind} (${String(omission.count)})`).join(", ")}.`,
    );
  }
  lines.push("", "--- transcript ---");
  const { entries, dropped } = boundedTranscript(bundle.transcript.entries);
  if (dropped > 0) {
    lines.push(
      `[${String(dropped)} earlier entries omitted for length; the most recent are below]`,
    );
  }
  for (const entry of entries) {
    const status = entry.status === "completed" ? "" : ` (${entry.status})`;
    lines.push("", `${entry.role}${status}:`, entry.text);
  }
  return lines.join("\n");
}

export const HANDOVER_SUMMARY_SECTIONS = ["Where the work stands", "What comes next"] as const;

/**
 * The instruction for the agent's own summary turn in a handover note: where
 * the work stands and what comes next, over the same bounded cut a hand-off
 * reads. The note already lists the changed files and what stayed behind, so
 * the answer is asked to stay short and not repeat them; it is clipped,
 * redacted, and stripped of local paths after it returns.
 */
export function buildHandoverSummaryPrompt(
  bundle: ThreadExportBundle,
  purpose: "git-handover" | { readonly kind: "move"; readonly turns: MovedConversation["turns"] },
): string {
  const lines: string[] = [
    purpose === "git-handover"
      ? "This thread is being handed over through its Git branch to continue on another computer, without you."
      : "This thread is moving to another computer of the same person.",
    "Write a short summary for whoever continues it: where the work stands and what comes next.",
    "Use only what the transcript below says; do not invent detail, and say plainly when something is unknown.",
    // Third-level headings: the note files the answer under its own `##` heading.
    "Answer in plain Markdown with exactly these `###` section headings, in this order:",
    ...HANDOVER_SUMMARY_SECTIONS.map((section) => `### ${section}`),
    "Stay under 300 words. Do not list changed files, name folders on this computer, or add a preamble or closing remarks.",
    "",
    `Thread: ${bundle.octant.title} (${bundle.octant.mode} mode)`,
  ];
  if (bundle.evidence.completion !== undefined) {
    lines.push(
      `Delivery: ${bundle.evidence.completion.deliveryTarget} — ${bundle.evidence.completion.satisfactionEvidence}`,
    );
  }
  lines.push("", "--- transcript ---");
  // The reviewed move already includes both inherited and local turns.
  // Apply the budget once, without appending the local export a second time.
  const { entries, dropped } = boundedTranscript(
    purpose === "git-handover" ? bundle.transcript.entries : moveTranscript(purpose.turns),
  );
  if (dropped > 0) {
    lines.push(
      `[${String(dropped)} earlier entries omitted for length; the most recent are below]`,
    );
  }
  for (const entry of entries) {
    const status = entry.status === "completed" ? "" : ` (${entry.status})`;
    lines.push("", `${entry.role}${status}:`, entry.text);
  }
  return lines.join("\n");
}

type PromptEntry = Pick<ThreadExportTranscriptEntry, "role" | "status" | "text">;

function moveTranscript(turns: MovedConversation["turns"]): readonly PromptEntry[] {
  return turns.flatMap<PromptEntry>((turn) => [
    { role: "user", status: "completed", text: turn.userText },
    ...turn.attempts.flatMap((attempt) =>
      attempt.responses.map<PromptEntry>((text) => ({
        role: "assistant",
        status: "completed",
        text,
      })),
    ),
  ]);
}

function boundedTranscript(entries: readonly PromptEntry[]): {
  readonly entries: readonly PromptEntry[];
  readonly dropped: number;
} {
  const kept: PromptEntry[] = [];
  let budget = MAX_TRANSCRIPT_CHARS;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined) continue;
    const text =
      entry.text.length > MAX_ENTRY_CHARS ? `${entry.text.slice(0, MAX_ENTRY_CHARS)}…` : entry.text;
    if (text.length > budget) break;
    budget -= text.length;
    kept.unshift({ role: entry.role, status: entry.status, text });
  }
  return { entries: kept, dropped: entries.length - kept.length };
}

/**
 * Markdown from the provider becomes the closed Canvas catalog: `#` lines are
 * headings, a fenced block is a code excerpt, and everything between them is
 * one rich-text block that keeps its Markdown, so lists, numbered steps,
 * emphasis and inline code read in the document as they did in the thread. A
 * rich-text block renders Markdown: flattening it here ran a list into one
 * line and a code block into prose.
 *
 * The document's title is its only first-level heading, so the provider's
 * shallowest heading becomes the second level and deeper ones keep their
 * distance from it; a `#` from the provider was set larger than the title.
 * A Markdown link keeps its words and loses its address, as it did when the
 * document was plain text; raw HTML is never rendered in a rich-text block.
 */
export function threadHandOffDocumentBlocks(markdown: string): ReadonlyArray<CanvasBlock> {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const fences = fenceSpans(lines);
  // One reading of the lines for both passes: a line inside a fence is code,
  // whatever it looks like, and a fence that never closes is no fence.
  const levels: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const close = fences.get(index);
    if (close !== undefined) {
      index = close;
      continue;
    }
    const heading = headingOf(lines[index] ?? "");
    if (heading !== undefined) levels.push(heading.level);
  }
  const shift = 2 - (levels.length === 0 ? 2 : Math.min(...levels));
  const blocks: CanvasBlock[] = [];
  let paragraph: string[] = [];
  let counter = 0;
  const nextId = () => {
    counter += 1;
    return `hand-off-${String(counter)}`;
  };
  const flush = () => {
    const text = paragraph.join("\n").trim();
    paragraph = [];
    if (text.length === 0) return;
    blocks.push({
      blockId: nextId(),
      schemaVersion: 1,
      kind: "rich-text",
      text: bounded(text),
    } as CanvasBlock);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? "").trimEnd();
    const close = fences.get(index);
    if (close !== undefined) {
      flush();
      const code = dedented(lines.slice(index + 1, close));
      if (code.length > 0) {
        blocks.push({
          blockId: nextId(),
          schemaVersion: 1,
          kind: "code-excerpt",
          language: (FENCE.exec(line)?.[2] ?? "text").replace(/\+/g, "p").slice(0, 64),
          code: bounded(code),
        } as CanvasBlock);
      }
      index = close;
      continue;
    }
    // A fence the provider never closed loses its marker and keeps its text,
    // headings included, so the document keeps its sections.
    if (FENCE.test(line)) continue;
    const heading = headingOf(line);
    if (heading !== undefined) {
      flush();
      blocks.push({
        blockId: nextId(),
        schemaVersion: 1,
        kind: "heading",
        level: Math.min(6, Math.max(2, heading.level + shift)),
        text: bounded(heading.text),
      } as CanvasBlock);
      continue;
    }
    paragraph.push(withoutLinks(line));
  }
  flush();
  if (blocks.length <= MAX_DOCUMENT_BLOCKS) return blocks;
  const head = blocks.slice(0, MAX_DOCUMENT_BLOCKS - 1);
  const tail = blocks
    .slice(MAX_DOCUMENT_BLOCKS - 1)
    .map((block) => ("text" in block ? block.text : "code" in block ? block.code : ""))
    .join("\n\n");
  return [
    ...head,
    {
      blockId: "hand-off-tail",
      schemaVersion: 1,
      kind: "rich-text",
      text: bounded(tail),
    } as CanvasBlock,
  ];
}

/** A fence line: its run of three or more backticks or tildes, then a language. */
const FENCE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9][A-Za-z0-9._+-]*)?/;

/**
 * Where each fence opens and closes, by line. A fence closes on a line that is
 * only a run of its own character, at least as long as the one that opened
 * it, so a ```ts line inside a ~~~ block is code and a longer closing run
 * still closes. A fence with no closing line is left out.
 */
function fenceSpans(lines: ReadonlyArray<string>): ReadonlyMap<number, number> {
  const spans = new Map<number, number>();
  for (let index = 0; index < lines.length; index += 1) {
    const run = FENCE.exec(lines[index] ?? "")?.[1];
    if (run === undefined) continue;
    const close = lines.findIndex((line, at) => at > index && closesFence(line, run));
    if (close === -1) continue;
    spans.set(index, close);
    index = close;
  }
  return spans;
}

function closesFence(line: string, opening: string): boolean {
  const run = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
  return run !== undefined && run.charAt(0) === opening.charAt(0) && run.length >= opening.length;
}

/** A Markdown heading line with words in it, at its own level. */
function headingOf(line: string): { readonly level: number; readonly text: string } | undefined {
  const heading = /^(#{1,6})\s+(.+)$/.exec(line.trimEnd());
  if (heading === null) return undefined;
  const text = headingText(heading[2] ?? "");
  return text.length === 0 ? undefined : { level: heading[1]?.length ?? 2, text };
}

/**
 * Code keeps its shape: the indentation all its lines share goes, so a
 * snippet from inside a function starts at the margin, and what is left is
 * trimmed, since a Canvas text never starts or ends with whitespace.
 */
function dedented(lines: ReadonlyArray<string>): string {
  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => /^[ \t]*/.exec(line)?.[0] ?? "");
  // Shared character for character: a tab and two spaces are not one
  // indentation, and counted alike a line lost what was not shared.
  let shared = indents[0] ?? "";
  for (const indent of indents) {
    while (!indent.startsWith(shared)) shared = shared.slice(0, -1);
  }
  return lines
    .map((line) => (line.trim().length === 0 ? "" : line.slice(shared.length).trimEnd()))
    .join("\n")
    .trim();
}

/** Within a block's length, and cut where no whitespace is left at the end. */
function bounded(text: string): string {
  return text.slice(0, MAX_BLOCK_CHARS).trimEnd();
}

const LINK = new RegExp(String.raw`!?\[([^\]]*)\]${MARKDOWN_TARGET}`, "g");

/** A link's words without its address; an image keeps its alternative text. */
function withoutLinks(text: string): string {
  return text.replace(LINK, "$1");
}

/** A heading block shows its text as written, so its inline marks go. */
function headingText(text: string): string {
  return withoutLinks(text)
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

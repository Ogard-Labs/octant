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
import type { ThreadExportBundle } from "@octant/contracts/thread-export";
import type { ThreadHandOffRefusalReason } from "@octant/contracts/thread-hand-off";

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
      `Canvas artifacts on this thread: ${bundle.evidence.artifacts.map((artifact) => artifact.title).join("; ")}.`,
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
  const { entries, dropped } = boundedTranscript(bundle);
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
export function buildHandoverSummaryPrompt(bundle: ThreadExportBundle): string {
  const lines: string[] = [
    "This thread is being handed over through its Git branch to continue on another computer, without you.",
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
  const { entries, dropped } = boundedTranscript(bundle);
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

function boundedTranscript(bundle: ThreadExportBundle): {
  readonly entries: ReadonlyArray<{ role: string; status: string; text: string }>;
  readonly dropped: number;
} {
  const kept: Array<{ role: string; status: string; text: string }> = [];
  let budget = MAX_TRANSCRIPT_CHARS;
  const entries = bundle.transcript.entries;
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
  const levels: number[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,6})\s+\S/.exec(line);
    if (heading !== null) levels.push(heading[1]?.length ?? 2);
  }
  const shift = 2 - (levels.length === 0 ? 2 : Math.min(...levels));
  const blocks: CanvasBlock[] = [];
  let paragraph: string[] = [];
  let fence: { readonly marker: string; readonly language: string; lines: string[] } | undefined;
  let counter = 0;
  const nextId = () => {
    counter += 1;
    return `hand-off-${String(counter)}`;
  };
  const flush = () => {
    const text = paragraph.join("\n").replace(/^\n+|\s+$/g, "");
    paragraph = [];
    if (text.trim().length === 0) return;
    blocks.push({
      blockId: nextId(),
      schemaVersion: 1,
      kind: "rich-text",
      text: text.slice(0, MAX_BLOCK_CHARS),
    } as CanvasBlock);
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (fence !== undefined) {
      if (line.trim() === fence.marker) {
        const code = fence.lines.join("\n").replace(/^\n+|\s+$/g, "");
        if (code.length > 0) {
          blocks.push({
            blockId: nextId(),
            schemaVersion: 1,
            kind: "code-excerpt",
            language: fence.language,
            code: code.slice(0, MAX_BLOCK_CHARS),
          } as CanvasBlock);
        }
        fence = undefined;
      } else fence.lines.push(line);
      continue;
    }
    const opening = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9][A-Za-z0-9._+-]*)?/.exec(line);
    if (opening !== null) {
      flush();
      fence = {
        marker: opening[1] ?? "```",
        language: (opening[2] ?? "text").replace(/\+/g, "p").slice(0, 64),
        lines: [],
      };
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading !== null) {
      flush();
      const text = headingText(heading[2] ?? "");
      if (text.length > 0) {
        blocks.push({
          blockId: nextId(),
          schemaVersion: 1,
          kind: "heading",
          level: Math.min(6, Math.max(2, (heading[1]?.length ?? 2) + shift)),
          text: text.slice(0, MAX_BLOCK_CHARS),
        } as CanvasBlock);
      }
      continue;
    }
    paragraph.push(withoutLinks(line));
  }
  // A fence the provider never closed keeps its text as prose.
  if (fence !== undefined) paragraph.push(...fence.lines);
  flush();
  if (blocks.length <= MAX_DOCUMENT_BLOCKS) return blocks;
  const head = blocks.slice(0, MAX_DOCUMENT_BLOCKS - 1);
  const tail = blocks
    .slice(MAX_DOCUMENT_BLOCKS - 1)
    .map((block) => ("text" in block ? block.text : "code" in block ? block.code : ""))
    .join("\n\n")
    .slice(0, MAX_BLOCK_CHARS);
  return [
    ...head,
    { blockId: "hand-off-tail", schemaVersion: 1, kind: "rich-text", text: tail } as CanvasBlock,
  ];
}

/** A link's words without its address; an image keeps its alternative text. */
function withoutLinks(text: string): string {
  return text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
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

import * as Clipboard from "expo-clipboard";
import {
  canvasTableRowCells,
  type CanvasBlock,
  type CanvasPlanTaskStatus,
  type CanvasVersion,
} from "@octant/contracts";
import {
  canvasDeckSlideBlocks,
  canvasDeckSlideTitle,
  whiteboardOutline,
  type WhiteboardPictureWords,
} from "@octant/domain";
import { tShared } from "../language/translate";

const STATUS_MARK: Readonly<Record<CanvasPlanTaskStatus, string>> = {
  todo: "[ ]",
  doing: "[~]",
  blocked: "[!]",
  done: "[x]",
};

function formatBlock(
  block: CanvasBlock,
  pictures: WhiteboardPictureWords,
  blocks: ReadonlyArray<CanvasBlock>,
): string | undefined {
  switch (block.kind) {
    case "heading":
      return `${"#".repeat(Math.min(Math.max(block.level, 1), 6))} ${block.text}`;
    case "rich-text":
      return block.text;
    case "callout":
      return `> **${block.title ?? block.tone}**: ${block.text}`;
    case "metric": {
      const value =
        block.unit === undefined ? String(block.value) : `${String(block.value)} ${block.unit}`;
      const delta =
        block.delta === undefined ? undefined : `(${block.delta >= 0 ? "+" : ""}${block.delta})`;
      return `- ${[block.label, value, delta].filter((entry) => entry !== undefined).join(" — ")}`;
    }
    case "plan": {
      const lines: string[] = [`## ${block.title}`];
      for (const phase of block.phases) {
        lines.push(`### ${phase.title}`);
        const tasks = block.tasks.filter((task) => String(task.phaseId) === String(phase.phaseId));
        if (tasks.length === 0) {
          lines.push("- (No cards)");
        } else {
          for (const task of tasks) {
            const note = task.notes === undefined ? "" : ` — ${task.notes}`;
            lines.push(`- ${STATUS_MARK[task.status]} ${task.title}${note}`);
          }
        }
      }
      return lines.join("\n");
    }
    case "table": {
      const header = block.columns.map((col) => col.label);
      const rows = block.rows.map((row) =>
        canvasTableRowCells(row).map((cell) => (cell === null ? "" : String(cell))),
      );
      return [
        `| ${header.join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...rows.map((cells) => `| ${cells.join(" | ")} |`),
      ].join("\n");
    }
    case "code-excerpt":
      return `\`\`\`${block.language ?? ""}\n${block.code}\n\`\`\``;
    case "design": {
      const frames = block.frames.map((frame) => `- ${frame.title}`).join("\n");
      return `### ${block.title} (Design · ${block.frames.length} ${block.frames.length === 1 ? "frame" : "frames"})\n${frames}`;
    }
    case "diagram":
      return `### Diagram (${block.nodes.length} nodes, ${block.edges.length} edges)`;
    case "chart":
      return `### ${block.title ?? "Chart"} (${block.chartType})`;
    case "map":
      return `### ${block.title ?? "Map"} (${block.markers.length} markers)`;
    case "deck": {
      // Each slide by its name and takeaway, in order; the notes stay behind.
      const entries = canvasDeckSlideBlocks(block, blocks);
      const lines = [
        `### ${block.title} (Deck · ${entries.length} ${entries.length === 1 ? "slide" : "slides"})`,
        ...entries.map((entry, index) => {
          const name = tShared(canvasDeckSlideTitle(entry, index + 1));
          const takeaway = entry.slide.takeaway;
          return `${String(index + 1)}. ${name}${takeaway === undefined ? "" : ` — ${takeaway}`}`;
        }),
      ];
      return lines.join("\n");
    }
    case "whiteboard": {
      const outline = whiteboardOutline(block, pictures);
      const lines = [`### ${block.title ?? "Whiteboard"}`];
      for (const group of outline.groups) {
        lines.push(`#### ${group.label ?? "Elsewhere on the board"}`);
        for (const entry of group.entries) lines.push(`- ${entry}`);
      }
      if (outline.links.length > 0) {
        lines.push("#### Connections");
        for (const link of outline.links) lines.push(`- ${link}`);
      }
      return lines.join("\n");
    }
    default:
      return undefined;
  }
}

/**
 * Build a clean, portable Markdown snapshot of a Canvas version for the
 * mobile clipboard. Never includes host paths, tokens, or internal ids.
 */
export function formatCanvasSnapshot(version: CanvasVersion): string {
  const sections: string[] = [`# ${version.definition.title}`, `Version ${version.sequence}`];
  // A picture on a whiteboard reads as the alt text of the image block it names.
  const alts = new Map(
    version.definition.blocks.flatMap((block) =>
      block.kind === "image" ? [[String(block.blockId), block.alt] as const] : [],
    ),
  );
  const pictures: WhiteboardPictureWords = (imageBlockId) => alts.get(imageBlockId);
  for (const block of version.definition.blocks) {
    const formatted = formatBlock(block, pictures, version.definition.blocks);
    if (formatted !== undefined && formatted.trim().length > 0) {
      sections.push(formatted);
    }
  }
  return sections.join("\n\n");
}

export type CanvasSnapshotCopyResult =
  | { readonly status: "copied"; readonly text: string }
  | { readonly status: "failed"; readonly message: string };

/** Copy a Canvas snapshot summary to the phone's clipboard without claiming failure as success. */
export async function copyCanvasSnapshot(
  version: CanvasVersion,
  writeText: (text: string) => Promise<void> = (text) =>
    Clipboard.setStringAsync(text).then(() => undefined),
): Promise<CanvasSnapshotCopyResult> {
  const text = formatCanvasSnapshot(version);
  try {
    await writeText(text);
    return { status: "copied", text };
  } catch {
    return { status: "failed", message: "Could not copy snapshot." };
  }
}

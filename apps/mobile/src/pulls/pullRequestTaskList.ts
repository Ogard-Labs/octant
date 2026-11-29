export interface DescriptionTaskItem {
  readonly taskIndex: number;
  readonly lineIndex: number;
  readonly checked: boolean;
  readonly text: string;
}

export type DescriptionSegment =
  | { readonly kind: "markdown"; readonly text: string }
  | { readonly kind: "tasks"; readonly items: ReadonlyArray<DescriptionTaskItem> };

const FENCE_PATTERN = /^\s*(?:`{3,}|~{3,})/;
const TASK_LINE_PATTERN = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.*)$/;

/**
 * Splits a pull request description into alternating prose markdown chunks and
 * GFM task-list runs (ignoring lines inside fenced code blocks) so task items
 * can be toggled directly while prose and code blocks keep normal markdown
 * rendering.
 */
export function splitDescriptionWithTasks(markdown: string): ReadonlyArray<DescriptionSegment> {
  const lines = markdown.split("\n");
  const segments: DescriptionSegment[] = [];
  let inFence = false;
  let taskIndex = 0;
  let proseBuffer: string[] = [];
  let taskBuffer: DescriptionTaskItem[] = [];

  const flushProse = () => {
    if (proseBuffer.length === 0) return;
    const text = proseBuffer.join("\n");
    proseBuffer = [];
    if (text.trim().length > 0) {
      segments.push({ kind: "markdown", text });
    }
  };

  const flushTasks = () => {
    if (taskBuffer.length === 0) return;
    segments.push({ kind: "tasks", items: taskBuffer });
    taskBuffer = [];
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex] ?? "";
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      flushTasks();
      proseBuffer.push(rawLine);
      continue;
    }
    const match = !inFence ? TASK_LINE_PATTERN.exec(line) : null;
    if (match !== null) {
      flushProse();
      taskBuffer.push({
        taskIndex,
        lineIndex,
        checked: (match[2] ?? "").toLowerCase() === "x",
        text: match[4] ?? "",
      });
      taskIndex += 1;
    } else {
      flushTasks();
      proseBuffer.push(rawLine);
    }
  }
  flushTasks();
  flushProse();
  return segments;
}

/**
 * Flips the N-th GFM task-list checkbox (outside fenced code blocks) without
 * altering any other line or line ending in the pull request description.
 */
export function toggleDescriptionTaskItem(
  markdown: string,
  targetTaskIndex: number,
): string | undefined {
  if (!Number.isSafeInteger(targetTaskIndex) || targetTaskIndex < 0) return undefined;
  const lines = markdown.split("\n");
  let inFence = false;
  let currentIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const hasCarriageReturn = rawLine.endsWith("\r");
    const line = hasCarriageReturn ? rawLine.slice(0, -1) : rawLine;
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      continue;
    }
    const match = !inFence ? TASK_LINE_PATTERN.exec(line) : null;
    if (match === null) continue;
    if (currentIndex === targetTaskIndex) {
      const checked = (match[2] ?? "").toLowerCase() === "x";
      const nextMark = checked ? " " : "x";
      const updated = `${match[1] ?? ""}${nextMark}${match[3] ?? ""}${match[4] ?? ""}`;
      lines[i] = hasCarriageReturn ? `${updated}\r` : updated;
      return lines.join("\n");
    }
    currentIndex += 1;
  }
  return undefined;
}

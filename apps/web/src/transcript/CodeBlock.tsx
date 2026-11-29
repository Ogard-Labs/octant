import { Check, Copy } from "../ui/icons";
import { useEffect, useState } from "react";
import type { EditorColorProjection } from "@octant/theme/editor-colors";
import { useEditorColorProjection } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";

export interface CodeBlockProps {
  readonly code: string;
  /** The fence's language tag, when the author gave one. */
  readonly language?: string | undefined;
}

type CopyState = "idle" | "copied" | "refused";

/** How long the control reports the outcome before it offers to copy again. */
const COPY_RECEIPT_MS = 1600;

/**
 * A fenced code block in a reply, the same in Chat, Work, and Code: a header
 * strip naming the language with a copy control at its end, then the code.
 * Copying is reported honestly — a host with no clipboard says so instead of
 * claiming the text was taken.
 */
export function CodeBlock(props: CodeBlockProps) {
  const [state, setState] = useState<CopyState>("idle");
  const colors = useEditorColorProjection();
  const lines = useColorizedLines(props.code, props.language, colors);

  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), COPY_RECEIPT_MS);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <div className="code-block">
      <div className="code-block__header">
        {props.language === undefined ? null : (
          <span className="code-block__language">{props.language}</span>
        )}
        <OctantButton
          aria-label="Copy code"
          className="code-block__copy"
          onClick={() => {
            void copyToClipboard(props.code).then((copied) =>
              setState(copied ? "copied" : "refused"),
            );
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          {state === "copied" ? (
            <Check aria-hidden="true" className="size-(--oct-icon-xs)" />
          ) : (
            <Copy aria-hidden="true" className="size-(--oct-icon-xs)" />
          )}
          <span>{copyLabel(state)}</span>
        </OctantButton>
      </div>
      <pre className="code-block__pre">
        <code>
          {lines === undefined
            ? props.code
            : lines.map((line, lineIndex) => (
                <span key={lineIndex}>
                  {lineIndex === 0 ? null : "\n"}
                  {line.map((run, runIndex) => (
                    <span className={run.className} key={runIndex}>
                      {run.text}
                    </span>
                  ))}
                </span>
              ))}
        </code>
      </pre>
    </div>
  );
}

interface ColoredRun {
  readonly className: string;
  readonly text: string;
}

/**
 * The code in the Files editor's syntax colours, once the editor's engine has
 * loaded: the block draws plain first, and the engine loads on demand, never
 * with the window, so a reply without code costs the first paint nothing. A
 * fence with no language, one the editor does not know, or an engine that
 * fails to load stays plain. Monaco's HTML is read back as text and its colour
 * classes alone, so nothing a reply wrote is ever parsed as markup.
 */
function useColorizedLines(
  code: string,
  language: string | undefined,
  colors: EditorColorProjection,
): ReadonlyArray<ReadonlyArray<ColoredRun>> | undefined {
  const [colored, setColored] = useState<{
    readonly code: string;
    readonly lines: ReadonlyArray<ReadonlyArray<ColoredRun>>;
  }>();
  useEffect(() => {
    if (language === undefined || code.length === 0) return undefined;
    let current = true;
    void import("../code/monacoRuntime")
      .then((runtime) => runtime.colorizeCode(code, language, colors))
      .then((html) => {
        if (current && html !== undefined) setColored({ code, lines: coloredLines(html) });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [code, language, colors]);
  // A newer code string draws plain until its own colours arrive, never with
  // an older string's runs.
  return colored?.code === code ? colored.lines : undefined;
}

/** Monaco's colorized HTML as lines of runs: its `<br>` ends a line, a `mtkN` span is a run. */
function coloredLines(html: string): ReadonlyArray<ReadonlyArray<ColoredRun>> {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  const lines: Array<Array<ColoredRun>> = [[]];
  const visit = (node: Node, className: string) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeName === "BR") {
        lines.push([]);
      } else if (child.nodeType === Node.TEXT_NODE) {
        // Monaco draws spaces as no-break spaces so they keep their width.
        const text = (child.textContent ?? "").replaceAll("\u00a0", " ");
        if (text.length > 0) lines[lines.length - 1]?.push({ className, text });
      } else if (child instanceof Element) {
        const token = Array.from(child.classList).filter((name) => /^mtk[0-9a-z]+$/.test(name));
        visit(child, token.length === 0 ? className : token.join(" "));
      }
    }
  };
  visit(root, "");
  // The colorizer ends the last line with a break of its own.
  if (lines.length > 1 && lines[lines.length - 1]?.length === 0) lines.pop();
  return lines;
}

function copyLabel(state: CopyState): string {
  switch (state) {
    case "idle":
      return "Copy";
    case "copied":
      return "Copied";
    case "refused":
      return "Not copied";
  }
}

async function copyToClipboard(value: string): Promise<boolean> {
  const clipboard = globalThis.navigator?.clipboard;
  if (clipboard === undefined || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

import { Check, Copy } from "../ui/icons";
import { memo, useEffect, useRef, useState } from "react";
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
export const CodeBlock = memo(function CodeBlock(props: CodeBlockProps) {
  const [state, setState] = useState<CopyState>("idle");
  const colors = useEditorColorProjection();
  const display = useColorizedLines(props.code, props.language, colors);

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
          aria-label={
            state === "copied" ? "Copied" : state === "refused" ? "Not copied" : "Copy code"
          }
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
        <span className="sr-only" role="status">
          {state === "copied" ? "Code copied" : state === "refused" ? "Could not copy code" : ""}
        </span>
      </div>
      <pre className="code-block__pre">
        <code>
          {display === undefined ? (
            props.code
          ) : (
            <>
              {display.lines.map((line, lineIndex) => (
                <span key={lineIndex}>
                  {lineIndex === 0 ? null : "\n"}
                  {line.map((run, runIndex) => (
                    <span className={run.className} key={runIndex}>
                      {run.text}
                    </span>
                  ))}
                </span>
              ))}
              {display.tail.length > 0 ? display.tail : null}
            </>
          )}
        </code>
      </pre>
    </div>
  );
});

interface ColoredRun {
  readonly className: string;
  readonly text: string;
}

interface ColorizedDisplay {
  readonly lines: ReadonlyArray<ReadonlyArray<ColoredRun>>;
  /** Plain text appended after the last highlighted prefix while streaming. */
  readonly tail: string;
}

const MAX_COLORIZED_CACHE = 128;
const STREAM_COLORIZE_DELAY_MS = 150;
const colorizedCacheByTheme = new WeakMap<
  EditorColorProjection,
  Map<string, ReadonlyArray<ReadonlyArray<ColoredRun>>>
>();

function readColorizedCache(
  colors: EditorColorProjection,
  key: string,
): ReadonlyArray<ReadonlyArray<ColoredRun>> | undefined {
  const bucket = colorizedCacheByTheme.get(colors);
  const hit = bucket?.get(key);
  if (bucket !== undefined && hit !== undefined) {
    bucket.delete(key);
    bucket.set(key, hit);
  }
  return hit;
}

function writeColorizedCache(
  colors: EditorColorProjection,
  key: string,
  lines: ReadonlyArray<ReadonlyArray<ColoredRun>>,
): void {
  let bucket = colorizedCacheByTheme.get(colors);
  if (bucket === undefined) {
    bucket = new Map();
    colorizedCacheByTheme.set(colors, bucket);
  }
  bucket.delete(key);
  bucket.set(key, lines);
  while (bucket.size > MAX_COLORIZED_CACHE) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

/**
 * The code in the Files editor's syntax colours, once the editor's engine has
 * loaded: the block draws plain first, and the engine loads on demand, never
 * with the window, so a reply without code costs the first paint nothing. A
 * fence with no language, one the editor does not know, or an engine that
 * fails to load stays plain. Monaco's HTML is read back as text and its colour
 * classes alone, so nothing a reply wrote is ever parsed as markup.
 *
 * While a code block is actively streaming, the last colored prefix stays
 * painted with the uncolored trailing delta appended after it and re-colorizes
 * on a brief debounce so each streaming tick never flashes plain text.
 */
function useColorizedLines(
  code: string,
  language: string | undefined,
  colors: EditorColorProjection,
): ColorizedDisplay | undefined {
  const cacheKey = language === undefined || code.length === 0 ? undefined : `${language}\0${code}`;
  const cached = cacheKey === undefined ? undefined : readColorizedCache(colors, cacheKey);
  const [colored, setColored] = useState<{
    readonly code: string;
    readonly colors: EditorColorProjection;
    readonly language: string;
    readonly lines: ReadonlyArray<ReadonlyArray<ColoredRun>>;
  }>();
  const hasPrefixRef = useRef(false);
  hasPrefixRef.current =
    colored !== undefined &&
    colored.language === language &&
    colored.colors === colors &&
    code.startsWith(colored.code);

  const latestRequestRef = useRef<
    | {
        readonly code: string;
        readonly language: string;
        readonly colors: EditorColorProjection;
        readonly cacheKey: string;
      }
    | undefined
  >(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestSeqRef = useRef(0);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (timerRef.current !== undefined) {
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
    };
  }, []);

  useEffect(() => {
    const cancelTimer = () => {
      if (timerRef.current !== undefined) {
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
    };
    const executeLatest = () => {
      const request = latestRequestRef.current;
      if (request === undefined) return;
      const cachedHit = readColorizedCache(request.colors, request.cacheKey);
      if (cachedHit !== undefined) {
        setColored((current) =>
          current?.code === request.code &&
          current.language === request.language &&
          current.colors === request.colors
            ? current
            : {
                code: request.code,
                colors: request.colors,
                language: request.language,
                lines: cachedHit,
              },
        );
        return;
      }
      const seq = ++requestSeqRef.current;
      void import("../code/monacoRuntime")
        .then((runtime) => runtime.colorizeCode(request.code, request.language, request.colors))
        .then((html) => {
          if (unmountedRef.current || seq !== requestSeqRef.current || html === undefined) return;
          const lines = coloredLines(html);
          writeColorizedCache(request.colors, request.cacheKey, lines);
          setColored({
            code: request.code,
            colors: request.colors,
            language: request.language,
            lines,
          });
        })
        .catch(() => undefined);
    };

    if (language === undefined || code.length === 0 || cacheKey === undefined) {
      cancelTimer();
      latestRequestRef.current = undefined;
      return undefined;
    }
    const hit = readColorizedCache(colors, cacheKey);
    if (hit !== undefined) {
      cancelTimer();
      latestRequestRef.current = undefined;
      setColored((current) =>
        current?.code === code && current.language === language && current.colors === colors
          ? current
          : { code, colors, language, lines: hit },
      );
      return undefined;
    }
    latestRequestRef.current = { code, language, colors, cacheKey };
    if (!hasPrefixRef.current) {
      cancelTimer();
      executeLatest();
      return undefined;
    }
    // Trailing throttle while streaming: let a scheduled colorize fire every
    // 150 ms instead of cancelling on every chunk so live code stays highlighted.
    if (timerRef.current === undefined) {
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        executeLatest();
      }, STREAM_COLORIZE_DELAY_MS);
    }
    return undefined;
  }, [cacheKey, code, language, colors]);

  if (cached !== undefined) {
    return { lines: cached, tail: "" };
  }
  if (
    colored !== undefined &&
    colored.language === language &&
    colored.colors === colors &&
    (colored.code === code || code.startsWith(colored.code))
  ) {
    return { lines: colored.lines, tail: code.slice(colored.code.length) };
  }
  return undefined;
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

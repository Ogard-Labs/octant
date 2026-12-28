import { Check, Copy } from "../ui/icons";
import { memo, useEffect, useRef, useState } from "react";
import type { EditorColorProjection } from "@octant/theme/editor-colors";
import { useEditorColorProjection } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";
import {
  coloredLines,
  readColorizedCache,
  writeColorizedCache,
  type ColoredRun,
} from "./colorizedCode";

export interface CodeBlockProps {
  readonly code: string;
  /** The fence's language tag, when the author gave one. */
  readonly language?: string | undefined;
  /** Draws the code with no copy control, as a slide does. */
  readonly still?: boolean | undefined;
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

  const language =
    props.language === undefined ? null : (
      <span className="code-block__language">{props.language}</span>
    );
  return (
    <div className="code-block">
      {props.still === true ? (
        language === null ? null : (
          <div className="code-block__header">{language}</div>
        )
      ) : (
        <div className="code-block__header">
          {language}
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
              <Check aria-hidden="true" size={16} />
            ) : (
              <Copy aria-hidden="true" size={16} />
            )}
            <span>{copyLabel(state)}</span>
          </OctantButton>
          <span className="sr-only" role="status">
            {state === "copied" ? "Code copied" : state === "refused" ? "Could not copy code" : ""}
          </span>
        </div>
      )}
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

export interface ColorizedDisplay {
  readonly lines: ReadonlyArray<ReadonlyArray<ColoredRun>>;
  /** Plain text appended after the last highlighted prefix while streaming. */
  readonly tail: string;
}

const STREAM_COLORIZE_DELAY_MS = 150;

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
export function useColorizedLines(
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
      const cacheResult = !hasPrefixRef.current;
      void import("../checkout/monacoRuntime")
        .then((runtime) => runtime.colorizeCode(request.code, request.language, request.colors))
        .then((html) => {
          if (unmountedRef.current || seq !== requestSeqRef.current || html === undefined) return;
          const lines = coloredLines(html);
          // Skip inserting intermediate streaming prefixes into the shared
          // 128-slot LRU cache so settled code blocks are not evicted.
          if (cacheResult) writeColorizedCache(request.colors, request.cacheKey, lines);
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

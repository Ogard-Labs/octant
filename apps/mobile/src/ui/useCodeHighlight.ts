import { useEffect, useRef, useState } from "react";
import { useTheme } from "../../design-system";
import { highlightCode, type CodeTokenLines } from "./codeHighlight";

/**
 * While a reply streams, its code grows every few characters; colouring it
 * again on each one would tokenize the whole block per character.
 */
const SETTLE_MS = 120;

/**
 * The colours of blocks that left the screen, newest last. A long transcript
 * mounts a row each time it scrolls into view, and a block that starts plain
 * there flashes on every pass.
 */
const kept = new Map<string, CodeTokenLines>();
const MAX_KEPT = 64;

function keep(key: string, lines: CodeTokenLines): void {
  kept.delete(key);
  kept.set(key, lines);
  const oldest = kept.keys().next().value;
  if (kept.size > MAX_KEPT && oldest !== undefined) kept.delete(oldest);
}

/**
 * The coloured lines last worked out for `code`. While a block is still
 * growing they cover only an earlier copy of it, so the caller draws them as
 * far as they still match and the rest plain (`HighlightedCode`).
 */
export function useCodeHighlight(
  code: string,
  grammar: string | undefined,
): CodeTokenLines | undefined {
  const { scheme } = useTheme();
  const key = `${scheme}\n${grammar ?? ""}\n${code}`;
  const [lines, setLines] = useState<CodeTokenLines | undefined>(() => kept.get(key));
  const drawn = useRef<{ readonly key: string; readonly lines: CodeTokenLines }>(undefined);
  const seen = useRef<string>(undefined);
  useEffect(() => {
    let current = true;
    const show = (next: CodeTokenLines | undefined) => {
      drawn.current = next === undefined ? undefined : { key, lines: next };
      setLines(next);
    };
    const colour = () => {
      void highlightCode(code, grammar, scheme).then((result) => {
        if (current) show(result.status === "highlighted" ? result.lines : undefined);
      });
    };
    const growing = seen.current !== undefined && seen.current !== code;
    seen.current = code;
    const known = kept.get(key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (known !== undefined) show(known);
    else if (growing) timer = setTimeout(colour, SETTLE_MS);
    else colour();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [code, grammar, key, scheme]);
  // Kept on the way out rather than as it is coloured, so a block that grows is
  // kept once and not once for each length it had.
  useEffect(
    () => () => {
      if (drawn.current !== undefined) keep(drawn.current.key, drawn.current.lines);
    },
    [],
  );
  return lines;
}

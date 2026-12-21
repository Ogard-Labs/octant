import {
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  canvasDesignMarkupHasJsx,
} from "@octant/contracts/canvas";
import { canvasDesignMarkupRefusal, designScriptElements } from "./canvasDesignPolicy";

/**
 * A running design may write its scripts as JSX (`<script type="text/jsx">`).
 * The host turns each into a plain script when it writes the page, with a
 * transform the caller supplies; nothing else in the markup changes. A script
 * that does not transform becomes one that throws why, so the page's bridge
 * reports it as it reports any other error the design's script throws.
 */

export type CanvasJsxTransform = (
  source: string,
) =>
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly message: string };

const JSX_TYPE = /(?:^|\s)type\s*=\s*(?:"text\/jsx"|'text\/jsx'|text\/jsx(?=[\s/]|$))/i;
const MAX_REPORTED_ERROR = 280;

/**
 * Text that could end the script element it is written into, or the comment
 * a browser's script parsing would open, made inert. Each stand-in means the
 * same inside a string, a template, or a pattern.
 */
function keptInItsElement(code: string): string {
  return code
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\u0021--")
    .replace(/--(!?)>/g, "--$1\\x3E");
}

function failedScript(message: string): string {
  return `throw new SyntaxError(${JSON.stringify(
    `This JSX could not be turned into script: ${message}`.slice(0, MAX_REPORTED_ERROR),
  )});`;
}

function rewritten(html: string, code: (source: string) => string): string {
  let next = "";
  let cursor = 0;
  for (const script of designScriptElements(html)) {
    if (!JSX_TYPE.test(script.attributes)) continue;
    next += html.slice(cursor, script.start);
    next += `<script>${keptInItsElement(code(html.slice(script.textStart, script.textEnd)))}</script>`;
    cursor = script.end;
  }
  return next + html.slice(cursor);
}

/**
 * Markup with each JSX script turned into a plain one. Only the script
 * elements a browser would find are rewritten, each whole, so a script
 * spelled inside a comment or an attribute stays as written. The result is
 * read by the design policy again, with `assets` as the design's declared
 * assets; should the policy refuse it, every JSX script becomes one that
 * throws why instead, and no transformed text is kept.
 */
export function rewriteDesignJsxScripts(
  html: string,
  transform: CanvasJsxTransform,
  assets: ReadonlySet<string> = new Set(),
): string {
  if (!canvasDesignMarkupHasJsx(html)) return html;
  const next = rewritten(html, (source) => {
    const outcome = transform(source);
    return outcome.ok ? outcome.code : failedScript(outcome.message);
  });
  if (canvasDesignMarkupRefusal(next, assets, true) === undefined) return next;
  return rewritten(html, () =>
    failedScript("the page it would write breaks a running design's rules."),
  );
}

/**
 * Markup with each JSX script turned into a plain one, for a page that runs
 * where nothing can transform it, as a public link does; `undefined` when a
 * script does not transform, when the result still reads as JSX or is longer
 * than a frame's markup may be, or when the design policy refuses the page it
 * would write. A page left without it keeps saying that it needs Octant to
 * run, rather than running a script that only throws.
 */
export function designJsxAsPlainScript(
  html: string,
  transform: CanvasJsxTransform,
  assets: ReadonlySet<string> = new Set(),
): string | undefined {
  if (!canvasDesignMarkupHasJsx(html)) return undefined;
  const refused: string[] = [];
  const next = rewritten(html, (source) => {
    const outcome = transform(source);
    if (outcome.ok) return outcome.code;
    refused.push(outcome.message);
    return "";
  });
  if (refused.length > 0 || canvasDesignMarkupHasJsx(next)) return undefined;
  if (next.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH) return undefined;
  return canvasDesignMarkupRefusal(next, assets, true) === undefined ? next : undefined;
}

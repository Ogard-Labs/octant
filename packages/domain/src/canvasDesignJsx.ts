import { canvasDesignMarkupHasJsx } from "@octant/contracts/canvas";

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

const SCRIPT_ELEMENT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const JSX_TYPE = /(?:^|\s)type\s*=\s*(?:"text\/jsx"|'text\/jsx'|text\/jsx(?=[\s/]|$))/i;
const MAX_REPORTED_ERROR = 280;

/** Text that could end the script element it is written into, made inert. */
function keptInItsElement(code: string): string {
  return code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\u0021--");
}

/** Markup with each JSX script turned into a plain one. */
export function rewriteDesignJsxScripts(html: string, transform: CanvasJsxTransform): string {
  if (!canvasDesignMarkupHasJsx(html)) return html;
  return html.replace(SCRIPT_ELEMENT, (whole, attributes: string, source: string) => {
    if (!JSX_TYPE.test(attributes)) return whole;
    const outcome = transform(source);
    const code = outcome.ok
      ? outcome.code
      : `throw new SyntaxError(${JSON.stringify(
          `This JSX could not be turned into script: ${outcome.message}`.slice(
            0,
            MAX_REPORTED_ERROR,
          ),
        )});`;
    return `<script>${keptInItsElement(code)}</script>`;
  });
}

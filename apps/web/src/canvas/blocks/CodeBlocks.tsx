import type { CanvasBlock, CanvasDiffLine } from "@octant/contracts/canvas";
import { canvasDiffLanguage, canvasPseudocodeRuns } from "@octant/domain/canvas-document-policy";
import { useEditorColorProjection } from "../../theme/ThemeSettingsProvider";
import { useColorizedLines } from "../../transcript/CodeBlock";

type Block = Extract<CanvasBlock, { readonly kind: "code-excerpt" | "pseudocode" | "diff" }>;

const diffPrefix: Record<CanvasDiffLine["kind"], string> = {
  add: "+",
  remove: "-",
  context: " ",
};

const diffAriaLabel: Record<CanvasDiffLine["kind"], string> = {
  add: "added line",
  remove: "removed line",
  context: "context line",
};

/**
 * Code in the editor's syntax colours, once the editor's engine has loaded on
 * demand, exactly as a fence in the transcript is coloured; plain until then,
 * and plain for a language the editor does not know.
 */
function ColoredCode(props: { readonly code: string; readonly language: string | undefined }) {
  const colors = useEditorColorProjection();
  const display = useColorizedLines(props.code, props.language, colors);
  if (display === undefined) return <>{props.code}</>;
  return (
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
  );
}

/**
 * One hunk's lines, each coloured in the language its header names. The
 * hunk's text is coloured whole, so a string or a comment that spans lines
 * keeps its colour, and each line keeps its own add or remove mark.
 */
function DiffHunkLines(props: {
  readonly lines: ReadonlyArray<CanvasDiffLine>;
  readonly language: string | undefined;
}) {
  const colors = useEditorColorProjection();
  const display = useColorizedLines(
    props.lines.map((line) => line.text).join("\n"),
    props.language,
    colors,
  );
  return (
    <>
      {props.lines.map((line, lineIndex) => (
        <span
          key={lineIndex}
          aria-label={diffAriaLabel[line.kind]}
          className={`canvas-block__diff-line canvas-block__diff-line--${line.kind}`}
        >
          {diffPrefix[line.kind]}
          {display === undefined || display.tail.length > 0
            ? line.text
            : (display.lines[lineIndex] ?? []).map((run, runIndex) => (
                <span className={run.className} key={runIndex}>
                  {run.text}
                </span>
              ))}
        </span>
      ))}
    </>
  );
}

export function CodeBlocks({ block }: { readonly block: Block }) {
  switch (block.kind) {
    case "code-excerpt":
      return (
        <section className="canvas-block__code">
          <div className="canvas-block__code-head">
            <span>{block.language}</span>
            {block.startLine !== undefined && block.endLine !== undefined ? (
              <span>
                lines {block.startLine}–{block.endLine}
              </span>
            ) : null}
          </div>
          <pre className="codeblock">
            <code>
              <ColoredCode code={block.code} language={block.language} />
            </code>
          </pre>
        </section>
      );
    case "pseudocode":
      return (
        <div className="canvas-block__pseudocode">
          <pre className="codeblock">
            <code>
              {canvasPseudocodeRuns(block.code).map((run, index) =>
                run.kind === "text" ? (
                  run.text
                ) : (
                  <span className={`canvas-pseudocode__${run.kind}`} key={index}>
                    {run.text}
                  </span>
                ),
              )}
            </code>
          </pre>
        </div>
      );
    case "diff":
      return (
        <div className="canvas-block__diff">
          {block.hunks.map((hunk, hunkIndex) => (
            <div key={hunkIndex} className="canvas-block__diff-hunk">
              <div className="canvas-block__diff-header">{hunk.header}</div>
              <pre className="codeblock">
                <code>
                  <DiffHunkLines language={canvasDiffLanguage(hunk.header)} lines={hunk.lines} />
                </code>
              </pre>
            </div>
          ))}
        </div>
      );
  }
}

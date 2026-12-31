import type { ReactNode } from "react";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

/**
 * What a saved file holds and leaves out. One line says what matters most;
 * the rest waits behind a disclosure, so the answer stands right under the
 * preview instead of below two paragraphs.
 */
export function CanvasDownloadNotes(props: {
  readonly children: ReactNode;
  readonly more: ReadonlyArray<string>;
}) {
  return (
    <div className="canvas-export__notes">
      <p className="artifact-panel__note">{props.children}</p>
      <OctantCollapsible
        chevronSize={12}
        summary="What the file holds"
        summaryClassName="canvas-export__notes-summary"
      >
        <ul className="canvas-export__notes-list">
          {props.more.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </OctantCollapsible>
    </div>
  );
}

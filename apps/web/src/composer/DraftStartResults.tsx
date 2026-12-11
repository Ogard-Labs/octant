import { OctantButton } from "../ui/base/OctantButton";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import type { DraftStartOutcome } from "./draftStartStay";
import "./draft-start-results.css";

export interface DraftStartResultRow {
  readonly label: string;
  readonly outcome: DraftStartOutcome;
}

export interface DraftStartResultsProps {
  readonly results: ReadonlyArray<DraftStartResultRow>;
}

/**
 * What each start a composer stayed on reached: a started thread can be opened
 * from here once the window lists it, and a refusal says why. Threads that
 * started stay started whatever happened to the others.
 */
export function DraftStartResults(props: DraftStartResultsProps) {
  const references = useThreadReferences();
  return (
    <ul className="draft-start-results">
      {props.results.map((result, index) => {
        const { outcome } = result;
        const threadId = outcome.threadId;
        const reference = threadId === undefined ? undefined : references.find(threadId);
        const open = references.open;
        return (
          <li className="draft-start-results__row" key={`${String(index)}:${result.label}`}>
            <span>
              {outcome.status === "started"
                ? `${result.label}: started.`
                : `${result.label}: ${outcome.reason}`}
            </span>
            {reference === undefined || open === undefined ? null : (
              <OctantButton onClick={() => open(reference)} size="sm" type="button" variant="link">
                Open
              </OctantButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}

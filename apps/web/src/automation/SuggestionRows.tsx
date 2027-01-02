import "../styles/page-list.css";
import { PageSection } from "../surface/PageSection";
import { OctantButton } from "../ui/base/OctantButton";

export interface SuggestionRow {
  readonly label: string;
  /** What a press starts from, in the words it fills in. */
  readonly detail?: string;
  readonly onSelect: () => void;
}

/** Ways to begin on a page that holds nothing yet: a part of the page, a row each. */
export function SuggestionRows(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<SuggestionRow>;
}) {
  return (
    <PageSection label={props.label}>
      <ul className="page-list">
        {props.rows.map((row) => (
          <li key={row.label}>
            <div className="page-row">
              <OctantButton
                className="page-row__open"
                onClick={row.onSelect}
                type="button"
                variant="bare"
              >
                <span className="page-row__title">
                  {row.label}
                  {row.detail === undefined ? null : <span className="oct-meta">{row.detail}</span>}
                </span>
              </OctantButton>
            </div>
          </li>
        ))}
      </ul>
    </PageSection>
  );
}

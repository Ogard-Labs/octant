import { Fragment, type ReactNode } from "react";

/** One fact of a row's quiet line: words, or a number in the ink of what it names. */
export type LineFact =
  | string
  | { readonly reference: string; readonly state: string; readonly prefix?: string };

/** Facts joined by a middle dot, a number in the ink of what it names. */
export function factLine(facts: ReadonlyArray<LineFact>): ReactNode {
  return facts
    .filter((fact) => fact !== "")
    .map((fact, index) => {
      const separator = index === 0 ? "" : " · ";
      if (typeof fact === "string") return separator + fact;
      return (
        <Fragment key={fact.reference}>
          {separator}
          {fact.prefix}
          <span data-forge-state={fact.state}>{fact.reference}</span>
        </Fragment>
      );
    });
}

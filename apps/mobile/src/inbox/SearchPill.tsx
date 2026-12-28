import { MOBILE_COPY } from "../copy";
import { FilterWord } from "../ui/FilterWord";

/**
 * The search a list is narrowed by, in the list itself, as Pull requests
 * shows it. The search field is a round button on Liquid Glass and on the
 * web, and a list that keeps its search across a fold opens with that button
 * closed, so without this the list was narrowed with nothing saying by what.
 */
export function SearchPill(props: {
  readonly search: string;
  readonly onClear: () => void;
  readonly testID: string;
}) {
  const search = props.search.trim();
  if (search.length === 0) return null;
  return (
    <FilterWord
      label={`“${search}” ×`}
      on
      onPress={props.onClear}
      spoken={`${MOBILE_COPY.clearSearch} ${search}`}
      testID={props.testID}
    />
  );
}

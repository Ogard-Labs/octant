import { Alert } from "react-native";
import type { MobileThreadDetail } from "@octant/contracts";
import { ListRow } from "../ui/NativeChrome";

const DETAILS: ReadonlyArray<readonly [MobileThreadDetail, string]> = [
  ["project", "Project icon"],
  ["computer", "Computer"],
  ["provider", "Provider"],
  ["age", "Last updated"],
  ["branch", "Branch"],
  ["pullRequest", "Pull request"],
];

/** What a thread's row says besides its title and status; in Thread views and in Settings. */
export function ThreadDetailChoices(props: {
  readonly hidden: ReadonlyArray<MobileThreadDetail>;
  readonly disabled: boolean;
  readonly onChange: (hidden: ReadonlyArray<MobileThreadDetail>) => void;
}) {
  const { hidden } = props;
  return DETAILS.map(([field, title], index) => {
    const off = hidden.includes(field);
    return (
      <ListRow
        key={field}
        label={title}
        testID={`mobile-thread-detail-${field}`}
        last={index === DETAILS.length - 1}
        accessibilityLabel={`${title}, ${off ? "hidden" : "shown"}`}
        accessory={off ? "none" : "check"}
        disabled={props.disabled}
        onPress={() =>
          props.onChange(off ? hidden.filter((entry) => entry !== field) : [...hidden, field])
        }
      />
    );
  });
}

/** Says why a computer did not keep a change to its thread views. */
export function sayViewsNotSaved(error: unknown) {
  const category = error instanceof Error && "category" in error ? error.category : undefined;
  Alert.alert(
    "Couldn’t save thread view",
    category === "stale"
      ? "Another device changed these settings. Review the latest choices and try again."
      : category === "incompatible"
        ? "Update Octant on the computer to sync thread views."
        : "Check your connection and access to this computer, then try again.",
  );
}

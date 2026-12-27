import DateTimePicker from "@expo/ui/community/datetime-picker";
import { useState } from "react";
import { useTheme } from "../../design-system";
import type { DateTimeFieldProps } from "./DateTimeField.types";
import { dateTimeLabel, withPickedPart } from "./dateTimeParts";
import { ListRow } from "./NativeChrome";
import { tShared } from "../language/translate";

export type { DateTimeFieldProps } from "./DateTimeField.types";

/** One row of a grouped list that opens Android's own date or time dialog. */
export function DateTimeField(props: DateTimeFieldProps) {
  const { colors, scheme } = useTheme();
  const [open, setOpen] = useState(false);
  const { label, mode, onChange, value } = props;
  const words = dateTimeLabel(value, mode);
  return (
    <>
      <ListRow
        accessibilityLabel={`${label}, ${tShared(words)}`}
        accessory="none"
        disabled={props.disabled === true}
        label={label}
        last
        onPress={() => setOpen(true)}
        value={tShared(words)}
        valueTone={colors.accent}
      />
      {open ? (
        // The dialog opens as it mounts and is taken down by either answer.
        <DateTimePicker
          accentColor={colors.accent}
          mode={mode}
          onDismiss={() => setOpen(false)}
          onValueChange={(_event, picked) => {
            setOpen(false);
            onChange(withPickedPart(value, picked, mode));
          }}
          presentation="dialog"
          themeVariant={scheme}
          value={value}
          {...(props.minimum === undefined ? {} : { minimumDate: props.minimum })}
        />
      ) : null}
    </>
  );
}

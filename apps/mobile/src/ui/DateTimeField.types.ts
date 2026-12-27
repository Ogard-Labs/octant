/** A date, or a time of day, a person picks. */
export interface DateTimeFieldProps {
  readonly value: Date;
  /** The same instant with only its date, or only its time, changed. */
  readonly onChange: (next: Date) => void;
  readonly mode: "date" | "time";
  /** The earliest day the calendar offers. */
  readonly minimum?: Date;
  readonly label: string;
  readonly disabled?: boolean;
}

import { spokenLocale } from "../language/translate";

const pad = (value: number) => String(value).padStart(2, "0");

/** Takes only the part a picker is for, so a date chosen never moves the time. */
export function withPickedPart(value: Date, picked: Date, mode: "date" | "time"): Date {
  const next = new Date(value.getTime());
  if (mode === "date") {
    next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
  } else {
    next.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
  }
  return next;
}

/** The value as a browser's own date or time input writes it. */
export function dateTimeInputValue(value: Date, mode: "date" | "time"): string {
  return mode === "date"
    ? `${String(value.getFullYear()).padStart(4, "0")}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
    : `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

/** What a browser's input says, applied to the value; absent while it is half typed. */
export function dateTimeFromInput(
  value: Date,
  text: string,
  mode: "date" | "time",
): Date | undefined {
  const match =
    mode === "date" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : /^(\d{2}):(\d{2})/.exec(text);
  if (match === null) return undefined;
  const [, first = "", second = "", third = ""] = match;
  const picked =
    mode === "date"
      ? new Date(Number(first), Number(second) - 1, Number(third))
      : new Date(2000, 0, 1, Number(first), Number(second));
  return withPickedPart(value, picked, mode);
}

export function dateTimeLabel(value: Date, mode: "date" | "time"): string {
  return new Intl.DateTimeFormat(
    spokenLocale(),
    mode === "date"
      ? { weekday: "short", day: "numeric", month: "short", year: "numeric" }
      : { hour: "2-digit", minute: "2-digit" },
  ).format(value);
}
